// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import middleware from "../../backoffice-proxy";
import vercel from "../../vercel.json";
import nextConfig from "../../next.config.mjs";
import { CORELY_APP_ORIGIN } from "./corely-app-origin";

const origin = CORELY_APP_ORIGIN;
const proxyKey = "test-ingress-key-for-cli-routing-only";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Backoffice document headers", () => {
  it("denies framing on the SPA shell and keeps consent requests out of caches and referrers", async () => {
    const rewrites = await nextConfig.rewrites();
    expect(rewrites.beforeFiles).toContainEqual({
      source: "/openbuk/app/:path*",
      destination: "/_backoffice/index.html",
    });
    const fallback = rewrites.fallback.find(
      ({ destination }) => destination === "/_backoffice/index.html"
    );
    expect(fallback).toBeDefined();
    for (const path of [
      "/",
      "/dashboard",
      "/settings/mcp-connections",
      "/index.html",
      "/openbuk/app",
    ]) {
      expect(new RegExp("^" + fallback?.source + "$").test(path), path).toBe(true);
      const header = vercel.headers.find(
        ({ source, headers }) =>
          new RegExp("^" + source + "$").test(path) &&
          headers.some(({ key, value }) => key === "X-Frame-Options" && value === "DENY")
      );
      expect(header, path).toBeDefined();
    }
    expect(
      vercel.headers.find(({ source }) => source === "/settings/mcp-connections")?.headers
    ).toEqual(
      expect.arrayContaining([
        { key: "Cache-Control", value: "private, no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ])
    );
  });
});

describe("Previous student portal addresses", () => {
  function redirect(host: string, path: string) {
    for (const rule of vercel.redirects) {
      const hostMatch = new RegExp("^" + rule.has[0].value + "$").exec(host);
      const source = rule.source
        .replace("/:path*", "(?:/(?<path>.*))?")
        .replace(":workspace", "(?<workspace>[^/]+)");
      const pathMatch = new RegExp("^" + source + "$").exec(path);
      if (hostMatch && pathMatch) {
        const values = { ...hostMatch.groups, ...pathMatch.groups };
        return rule.destination
          .replace(":workspace", values.workspace ?? "")
          .replace("/:path*", values.path ? "/" + values.path : "");
      }
    }
    return undefined;
  }

  it.each([
    ["studio.portal.corely.one", "/", "/w/studio/portal"],
    ["studio.portal.corely.one", "/login", "/w/studio/portal/login"],
    ["studio.portal.corely.one", "/w/studio/login", "/w/studio/portal/login"],
    ["portal.corely.one", "/w/studio", "/w/studio/portal"],
  ])("redirects %s%s into the web app", (host, path, target) => {
    expect(redirect(host, path)).toBe(origin + target);
  });

  it("leaves the portal in the web app alone", () => {
    expect(redirect("app.corely.one", "/w/studio/portal")).toBeUndefined();
  });
});

describe("Corely production CLI sign-in ingress", () => {
  it("keeps scheduled support credential exchange and execution within the CLI SSO ingress", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetchUpstream = vi.fn(async (_url: URL, _options: RequestInit) => Response.json({}));
    vi.stubGlobal("fetch", fetchUpstream);
    const routes = [
      ["POST", "credentials"],
      ["GET", "capabilities?runId=synthetic"],
      ["POST", "operations/support.tickets.list"],
      ["POST", "grants/synthetic/revoke"],
    ];
    for (const [method, suffix] of routes) {
      const path = `/sso/cli/scheduled-support/${suffix}`;
      const response = await middleware(
        new Request(origin + path, { method, headers: { authorization: "Bearer synthetic" } })
      );
      expect(response?.status).toBe(200);
      expect(response?.headers.get("Cache-Control")).toContain("no-store");
      const [target, init] = fetchUpstream.mock.calls.at(-1)!;
      expect(target.toString()).toBe(`https://api.corely.one${path}`);
      expect(init.method).toBe(method);
      const forwarded = new Headers(init.headers);
      expect(forwarded.get("authorization")).toBe("Bearer synthetic");
      expect(forwarded.get("x-corely-sso-origin")).toBe(origin);
      expect(forwarded.get("x-corely-sso-proxy-key")).toBe(proxyKey);
    }
  });

  it("forwards only the opted-in finance register, document, and accounting export methods", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetchUpstream = vi.fn(async (_url: URL, _options: RequestInit) => new Response(null));
    vi.stubGlobal("fetch", fetchUpstream);
    const positive = [
      ["GET", "/finance-inbox/register?overdueOnly=true"],
      ["GET", "/finance/documents/expense/manual:expense-a/files/file-a"],
      ["GET", "/finance/documents/claim/claim-a/history"],
      ["POST", "/finance/documents/expense/manual:expense-a/supporting-files"],
      ["POST", "/purchasing/vendor-bill-exports"],
      ["POST", `/purchasing/vendor-bill-exports/${"a".repeat(64)}/archive`],
    ] as const;
    for (const [method, suffix] of positive) {
      await middleware(
        new Request(`${origin}/sso/cli${suffix}`, {
          method,
          headers: {
            authorization: "Bearer cli-fixture",
            "x-tenant-id": "tenant-a",
            "x-workspace-id": "workspace-a",
            "x-idempotency-key": "repeat-finance",
          },
        })
      );
      const call = fetchUpstream.mock.calls.at(-1)!;
      expect(call[0].toString()).toBe(`https://api.corely.one${suffix}`);
      expect(call[1].method).toBe(method);
      expect(new Headers(call[1].headers).get("x-workspace-id")).toBe("workspace-a");
    }

    for (const [method, suffix] of [
      ["POST", "/finance-inbox/register"],
      ["POST", "/finance/documents/claim/claim-a/supporting-files"],
      ["POST", "/finance/documents/expense/expense-a/payments/payment-a/pdf"],
      ["GET", "/purchasing/vendor-bill-exports"],
      ["GET", "/finance/documents/expense/expense-a/files/encoded%2Fsegment"],
    ]) {
      const response = await middleware(
        new Request(`${origin}/sso/cli${suffix}`, {
          method,
          headers: { authorization: "Bearer cli-fixture" },
        })
      );
      expect(response?.status).toBe(404);
    }
    expect(fetchUpstream).toHaveBeenCalledTimes(positive.length);
  });

  it("forwards the CLI start request and sets trusted ingress headers server-side", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetchUpstream = vi.fn(async (url: URL, options: RequestInit) => {
      const request = new Request(url, options);
      expect(request.url).toBe("https://api.corely.one/sso/cli/start");
      expect(request.method).toBe("POST");
      expect(request.headers.get("x-corely-sso-origin")).toBe(origin);
      expect(request.headers.get("x-corely-sso-proxy-key")).toBe(proxyKey);
      expect(request.headers.get("x-forwarded-host")).toBeNull();
      expect(await request.json()).toEqual({ port: 44123 });
      return Response.json({ redirectTo: `${origin}/sso/authorize?request=example` });
    });
    vi.stubGlobal("fetch", fetchUpstream);

    const response = await middleware(
      new Request(`${origin}/sso/cli/start`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-corely-sso-origin": "https://caller.example",
          "x-corely-sso-proxy-key": "caller-controlled-key",
          "x-forwarded-host": "caller.example",
        },
        body: JSON.stringify({ port: 44123 }),
      })
    );
    expect(fetchUpstream).toHaveBeenCalledOnce();
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      redirectTo: `${origin}/sso/authorize?request=example`,
    });
  });

  it("preserves the browser request, session cookies, and loopback redirect", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const cookie = "__Host-corely-login=session; Path=/; Secure; HttpOnly; SameSite=Lax";
    const location = "http://127.0.0.1:44123/auth/callback?state=example";
    const fetchUpstream = vi.fn(async (url: URL, options: RequestInit) => {
      const request = new Request(url, options);
      expect(request.url).toBe("https://api.corely.one/sso/cli/consent?request=example");
      expect(request.redirect).toBe("manual");
      expect(request.headers.get("origin")).toBe(origin);
      expect(request.headers.get("cookie")).toBe("__Host-corely-login=session");
      expect((await request.formData()).get("request")).toBe("example");
      return new Response(null, { status: 303, headers: { location, "set-cookie": cookie } });
    });
    vi.stubGlobal("fetch", fetchUpstream);

    const response = await middleware(
      new Request(`${origin}/sso/cli/consent?request=example`, {
        method: "POST",
        headers: { origin, cookie: "__Host-corely-login=session" },
        body: new URLSearchParams({ request: "example" }),
      })
    );
    expect(response?.status).toBe(303);
    expect(response?.headers.get("location")).toBe(location);
    expect(response?.headers.getSetCookie()).toEqual([cookie]);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("passes the consent page's same-origin referrer policy through and no weaker value", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    // Under no-referrer the browser sends `Origin: null` on the consent form's POST,
    // which the API rejects.
    for (const [upstream, expected] of [
      ["same-origin", "same-origin"],
      ["no-referrer", "no-referrer"],
      [null, "no-referrer"],
      ["unsafe-url", "no-referrer"],
      ["same-origin, unsafe-url", "no-referrer"],
    ] as const) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
          if (upstream !== null) {
            headers.set("referrer-policy", upstream);
          }
          return new Response("<!doctype html><form method=post></form>", { headers });
        })
      );
      const response = await middleware(
        new Request(`${origin}/sso/cli/consent?request=example`, {
          headers: { cookie: "__Host-corely-login=session" },
        })
      );
      expect(response?.status, String(upstream)).toBe(200);
      expect(response?.headers.get("referrer-policy"), String(upstream)).toBe(expected);
      expect(response?.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("preserves the CLI bearer credential and an empty logout response", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetchUpstream = vi.fn(async (_url: URL, options: RequestInit) => {
      expect(new Headers(options.headers).get("authorization")).toBe("Bearer cli-fixture");
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetchUpstream);

    const response = await middleware(
      new Request(`${origin}/sso/cli/logout`, {
        method: "POST",
        headers: { authorization: "Bearer cli-fixture" },
      })
    );
    expect(response?.status).toBe(204);
    expect(response?.body).toBeNull();
  });

  it("routes CLI CRM traffic to the existing import controller with workspace selectors", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const operation = "crm-import-" + "a".repeat(32) + "/rows?offset=50";
    const fetchUpstream = vi.fn(async (url: URL, options: RequestInit) => {
      expect(url.href).toBe(`https://api.corely.one/crm/imports/${operation}`);
      const headers = new Headers(options.headers);
      expect(headers.get("authorization")).toBe("Bearer cli-fixture");
      expect(headers.get("x-tenant-id")).toBe("test-tenant");
      expect(headers.get("x-workspace-id")).toBe("test-workspace");
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("x-corely-sso-proxy-key")).toBe(proxyKey);
      return Response.json({ items: [], nextOffset: null });
    });
    vi.stubGlobal("fetch", fetchUpstream);

    const response = await middleware(
      new Request(`${origin}/sso/cli/crm/imports/${operation}`, {
        headers: {
          authorization: "Bearer cli-fixture",
          "x-tenant-id": "test-tenant",
          "x-workspace-id": "test-workspace",
          "x-corely-sso-proxy-key": "caller-controlled",
          cookie: "test-cookie=browser-session",
        },
      })
    );
    expect(fetchUpstream).toHaveBeenCalledOnce();
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
  });

  it("routes CLI CRM record traffic with the idempotency key and without browser credentials", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetchUpstream = vi.fn(async (url: URL, options: RequestInit) => {
      expect(url.href).toBe("https://api.corely.one/crm/deals/deal-1/move-stage");
      expect(options.method).toBe("POST");
      const headers = new Headers(options.headers);
      expect(headers.get("authorization")).toBe("Bearer cli-fixture");
      expect(headers.get("x-idempotency-key")).toBe("retry-key-1");
      expect(headers.get("x-workspace-id")).toBe("test-workspace");
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("origin")).toBeNull();
      return Response.json({ id: "deal-1" });
    });
    vi.stubGlobal("fetch", fetchUpstream);

    const response = await middleware(
      new Request(`${origin}/sso/cli/crm/deals/deal-1/move-stage`, {
        method: "POST",
        headers: {
          authorization: "Bearer cli-fixture",
          "content-type": "application/json",
          "x-idempotency-key": "retry-key-1",
          "x-tenant-id": "test-tenant",
          "x-workspace-id": "test-workspace",
          origin: "https://attacker.example",
          cookie: "test-cookie=browser-session",
        },
        body: JSON.stringify({ newStageId: "won" }),
      })
    );
    expect(fetchUpstream).toHaveBeenCalledOnce();
    expect(response?.status).toBe(200);
  });

  it("forwards the CLI teaching routes for classes with the retry key and workspace", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const forwarded: string[] = [];
    const fetchUpstream = vi.fn(async (url: URL, options: RequestInit) => {
      forwarded.push(`${options.method} ${url.pathname}${url.search}`);
      const headers = new Headers(options.headers);
      expect(headers.get("authorization")).toBe("Bearer cli-fixture");
      expect(headers.get("x-tenant-id")).toBe("test-tenant");
      expect(headers.get("x-workspace-id")).toBe("test-workspace");
      expect(headers.get("x-idempotency-key")).toBe("retry-key-1");
      expect(headers.get("x-corely-sso-proxy-key")).toBe(proxyKey);
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("origin")).toBeNull();
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchUpstream);

    const routes = [
      "GET /classes/programs?levelTag=B1",
      "GET /classes/programs/program-1",
      "POST /classes/programs",
      "PATCH /classes/programs/program-1",
      "PUT /classes/programs/program-1/session-templates",
      "PUT /classes/programs/program-1/milestone-templates",
      "DELETE /classes/programs/program-1",
      "POST /classes/programs/program-1/create-cohort",
      "GET /classes/class-groups",
      "GET /classes/class-groups/group-1",
      "POST /classes/class-groups",
      "PATCH /classes/class-groups/group-1",
      "POST /classes/class-groups/group-1/lifecycle",
      "GET /classes/class-groups/group-1/team",
      "PUT /classes/class-groups/group-1/team",
      "GET /classes/class-groups/group-1/outcomes-summary",
      "POST /classes/class-groups/group-1/sessions/generate",
      "GET /classes/sessions?classGroupId=group-1",
      "GET /classes/sessions/session-1",
      "POST /classes/sessions",
      "POST /classes/sessions/recurring",
      "PATCH /classes/sessions/session-1",
      "GET /classes/enrollments",
      "POST /classes/enrollments",
      "PATCH /classes/enrollments/enrollment-1",
      "GET /classes/sessions/session-1/attendance",
      "PUT /classes/sessions/session-1/attendance",
      "GET /classes/class-groups/group-1/milestones",
      "POST /classes/class-groups/group-1/milestones",
      "PATCH /classes/milestones/milestone-1",
      "DELETE /classes/milestones/milestone-1",
      "PUT /classes/milestones/milestone-1/completions/enrollment-1",
      "GET /classes/class-groups/group-1/resources",
      "POST /classes/class-groups/group-1/resources",
      "PATCH /classes/resources/resource-1",
      "DELETE /classes/resources/resource-1",
      "PUT /classes/class-groups/group-1/resources/reorder",
      // Students are customer records; only the student routes are forwarded.
      "GET /customers/students?q=mai",
      "GET /customers/students/student-1",
      "POST /customers/students",
      "PATCH /customers/students/student-1",
    ];
    for (const route of routes) {
      const [method, path] = route.split(" ");
      const response = await middleware(
        new Request(`${origin}/sso/cli${path}`, {
          method,
          headers: {
            authorization: "Bearer cli-fixture",
            "content-type": "application/json",
            "x-idempotency-key": "retry-key-1",
            "x-tenant-id": "test-tenant",
            "x-workspace-id": "test-workspace",
            "x-corely-sso-proxy-key": "caller-controlled",
            origin: "https://attacker.example",
            cookie: "test-cookie=browser-session",
          },
          ...(["GET", "DELETE"].includes(method) ? {} : { body: "{}" }),
        })
      );
      expect(response?.status, route).toBe(200);
    }
    expect(forwarded).toEqual(routes);
  });

  it("keeps class billing, applications and unlisted class paths out of the CLI ingress", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const targets: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => {
        targets.push(url.pathname);
        return Response.json({});
      })
    );

    for (const route of [
      "GET /classes",
      "GET /classes/settings",
      "PATCH /classes/settings",
      "GET /classes/billing/preview?month=2027-02",
      "POST /classes/billing/runs",
      "POST /classes/billing/runs/run-1/lock",
      "GET /classes/billing/runs/run-1/send-progress/stream",
      "GET /classes/enrollments/enrollment-1/billing-plan",
      "PUT /classes/enrollments/enrollment-1/billing-plan",
      "POST /classes/enrollments/enrollment-1/billing-plan/generate-invoices",
      "POST /classes/enrollments/enrollment-1/approve",
      "POST /classes/class-groups/group-1/applications",
      "GET /classes/teacher/dashboard/summary",
      // A listed path with a method the API route does not take.
      "DELETE /classes/sessions/session-1",
      "DELETE /classes/enrollments/enrollment-1",
      "POST /classes/sessions/session-1/attendance",
      "PUT /classes/programs/program-1",
      // Paths that try to leave the listed routes.
      "GET /classes/programs/..%2Fbilling%2Fpreview",
      "GET /classes/programs/program-1.json",
      "GET /classes/sessions/session-1/attendance/extra",
      // Every customer route other than the student ones.
      "GET /customers",
      "GET /customers?role=STUDENT",
      "POST /customers",
      "GET /customers/search?q=mai",
      "GET /customers/customer-1",
      "PATCH /customers/customer-1",
      "POST /customers/customer-1/archive",
      "GET /customers/student-1/guardians",
      "POST /customers/student-1/primary-payer",
      "POST /customers/student-1/lifecycle-status",
      "DELETE /customers/students/student-1",
      "PUT /customers/students/student-1",
      "POST /customers/students/student-1",
      "POST /customers/students/student-1/archive",
      "GET /customers/students/student-1/guardians",
      "GET /customers/students/..%2Fsearch",
      "GET /classesx/programs",
    ]) {
      const [method, path] = route.split(" ");
      const response = await middleware(
        new Request(`${origin}/sso/cli${path}`, {
          method,
          headers: { authorization: "Bearer cli-fixture", "x-workspace-id": "test-workspace" },
        })
      );
      if (!path.startsWith("/classesx")) {
        expect(response?.status, route).toBe(404);
      }
    }
    // Only the path outside /classes reaches the API, and it stays under /sso/cli, where only
    // the SSO controllers live.
    expect(targets).toEqual(["/sso/cli/classesx/programs"]);
  });

  it("gives CRM AI routes a longer upstream timeout than other CRM routes", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({}))
    );
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      for (const [path, expected] of [
        ["/sso/cli/crm/deals/deal-1/ai/insights", 55_000],
        ["/sso/cli/crm/activities/ai/extract", 55_000],
        ["/sso/cli/crm/comms/ai/summarize", 55_000],
        ["/sso/cli/crm/workspaces/ws-1/channel-templates/ai/generate", 55_000],
        ["/sso/cli/crm/ai/settings", 10_000],
        ["/sso/cli/crm/deals/deal-1", 10_000],
      ] as const) {
        timeout.mockClear();
        await middleware(new Request(`${origin}${path}`));
        expect(timeout, path).toHaveBeenCalledWith(expected);
      }
    } finally {
      timeout.mockRestore();
    }
  });

  it("routes CLI receipt uploads and lists to the receipt inbox collection only", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const calls: { url: string; method?: string; headers: Headers }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, options: RequestInit) => {
        calls.push({
          url: url.href,
          method: options.method,
          headers: new Headers(options.headers),
        });
        return Response.json({});
      })
    );
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const headers = {
      authorization: "Bearer cli-fixture",
      "content-type": "application/json",
      "x-idempotency-key": "upload-key-1",
      "x-tenant-id": "test-tenant",
      "x-workspace-id": "test-workspace",
      origin: "https://attacker.example",
      cookie: "test-cookie=browser-session",
    };
    try {
      await middleware(
        new Request(`${origin}/sso/cli/expense-receipts`, {
          method: "POST",
          headers,
          body: JSON.stringify({ fileName: "receipt.pdf" }),
        })
      );
      expect(timeout).toHaveBeenLastCalledWith(55_000);
      await middleware(new Request(`${origin}/sso/cli/expense-receipts?after=cursor`, { headers }));
      expect(timeout).toHaveBeenLastCalledWith(10_000);
      for (const path of [
        "/sso/cli/expense-receipts/settings",
        "/sso/cli/expense-receipts/resend",
        "/sso/cli/expense-receipts/receipt-1/assignment",
        "/sso/cli/expense-receiptsx",
        "/sso/cli/expenses",
      ]) {
        await middleware(new Request(`${origin}${path}`, { headers }));
      }
    } finally {
      timeout.mockRestore();
    }

    expect(calls.map(({ url, method }) => [method, url])).toEqual([
      ["POST", "https://api.corely.one/expense-receipts"],
      ["GET", "https://api.corely.one/expense-receipts?after=cursor"],
      // Other receipt routes stay under /sso/cli, where only the SSO controllers live.
      ["GET", "https://api.corely.one/sso/cli/expense-receipts/settings"],
      ["GET", "https://api.corely.one/sso/cli/expense-receipts/resend"],
      ["GET", "https://api.corely.one/sso/cli/expense-receipts/receipt-1/assignment"],
      ["GET", "https://api.corely.one/sso/cli/expense-receiptsx"],
      ["GET", "https://api.corely.one/sso/cli/expenses"],
    ]);
    const [upload] = calls;
    expect(upload.headers.get("authorization")).toBe("Bearer cli-fixture");
    expect(upload.headers.get("x-idempotency-key")).toBe("upload-key-1");
    expect(upload.headers.get("x-tenant-id")).toBe("test-tenant");
    expect(upload.headers.get("x-workspace-id")).toBe("test-workspace");
    expect(upload.headers.get("x-corely-sso-proxy-key")).toBe(proxyKey);
    expect(upload.headers.get("cookie")).toBeNull();
    expect(upload.headers.get("origin")).toBeNull();
  });

  it("forwards only the exact Finance CLI batch operations and strips browser credentials", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetch = vi.fn(async (_url: URL, _options: RequestInit) => Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const finance = "/finance/cli/payment-batches";
    const batch = "2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a";
    const headers = {
      authorization: "Bearer synthetic-handle",
      "x-workspace-id": "synthetic-workspace",
      "x-tenant-id": "synthetic-tenant",
      "x-idempotency-key": "fixture-key",
      cookie: "test-cookie=browser-session",
    };
    const allowed = [
      ["GET", finance],
      ["POST", finance],
      ["GET", `${finance}/${batch}`],
      ["POST", `${finance}/preview`],
      ["POST", `${finance}/${batch}/reconciliation/confirm`],
    ];
    for (const [method, path] of allowed) {
      expect(
        (await middleware(new Request(`${origin}/sso/cli${path}`, { method, headers })))?.status
      ).toBe(200);
    }
    for (const [method, path] of [
      ["GET", `${finance}/preview`],
      ["POST", `${finance}/${batch}`],
      ["PATCH", `${finance}/${batch}`],
      ["POST", `${finance}/${batch}/cancel`],
      ["POST", `${finance}/${batch}/reconciliation`],
      ["GET", `${finance}/${batch}/reconciliation/confirm`],
      ["POST", `${finance}/${batch}/reconciliation/reverse`],
      ["POST", `/finance/payment-batches/${batch}/reconciliation`],
      ["POST", `/finance/payment-batch-handoff/${batch}/send`],
      ["GET", `${finance}/not-an-id`],
      ["GET", `${finance}/${batch}%2freconciliation`],
    ]) {
      expect(
        (await middleware(new Request(`${origin}/sso/cli${path}`, { method, headers })))?.status
      ).toBe(404);
    }
    expect(fetch.mock.calls.map(([url, options]) => [options.method, url.pathname])).toEqual(
      allowed
    );
    const [, options] = fetch.mock.calls.at(-1) ?? [];
    const forwarded = new Headers(options?.headers);
    expect(forwarded.get("x-idempotency-key")).toBe("fixture-key");
    expect(forwarded.get("x-workspace-id")).toBe("synthetic-workspace");
    expect(forwarded.get("cookie")).toBeNull();
  });

  it("only maps the exact finance inbox GET collection for scoped CLI requests", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const upstream = vi.fn(async (_url: URL, _options: RequestInit) => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    const headers = {
      authorization: "Bearer cli-fixture",
      "x-tenant-id": "synthetic-tenant",
      "x-workspace-id": "synthetic-workspace",
      cookie: "browser-session=not-forwarded",
    };
    await middleware(
      new Request(`${origin}/sso/cli/finance-inbox?source=VENDOR_BILL&recordId=synthetic`, {
        headers,
      })
    );
    const [target, forwarded] = upstream.mock.calls[0];
    expect(target.href).toBe(
      "https://api.corely.one/finance-inbox?source=VENDOR_BILL&recordId=synthetic"
    );
    expect(new Headers(forwarded.headers).get("x-workspace-id")).toBe("synthetic-workspace");
    expect(new Headers(forwarded.headers).get("cookie")).toBeNull();

    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
      const denied = await middleware(
        new Request(`${origin}/sso/cli/finance-inbox`, { method, headers })
      );
      expect(denied?.status).toBe(405);
      expect(denied?.headers.get("allow")).toBe("GET");
    }
    expect(upstream).toHaveBeenCalledTimes(1);
    await middleware(new Request(`${origin}/sso/cli/finance-inbox/private`, { headers }));
    expect(upstream.mock.calls[1][0].pathname).toBe("/sso/cli/finance-inbox/private");
  });

  it("never rewrites CLI paths that could leave the CRM routes", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const targets: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => {
        targets.push(url.pathname);
        return new Response(null, { status: 404 });
      })
    );

    for (const path of [
      "/sso/cli/crm/deals%2F..%2F..%2Fapi",
      "/sso/cli/crm/deals.json",
      "/sso/cli/crm",
      "/sso/cli/crmx/deals",
      "/sso/cli/crm/a/b/c/d/e/f/g",
    ]) {
      await middleware(new Request(`${origin}${path}`));
    }
    // Unmatched CLI paths stay under /sso/cli, where only the SSO controllers live.
    expect(targets.every((target) => target.startsWith("/sso/cli/"))).toBe(true);
  });

  it("keeps unrelated routes and hosts outside the privileged ingress", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", proxyKey);
    const fetchUpstream = vi.fn();
    vi.stubGlobal("fetch", fetchUpstream);

    for (const url of [
      "https://pos.corely.one/sso/cli/start",
      "https://corely-web-example.vercel.app/sso/context",
      `${origin}/auth/login`,
      `${origin}/api/invoices`,
      `${origin}/sso/cli/../../api/session/login`,
    ]) {
      expect(await middleware(new Request(url))).toBeUndefined();
    }
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  it("fails closed when the proxy key is absent", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", undefined);
    const fetchUpstream = vi.fn();
    vi.stubGlobal("fetch", fetchUpstream);

    const response = await middleware(new Request(`${origin}/sso/context`));
    expect(response?.status).toBe(503);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });
});

describe("finance document CLI ingress", () => {
  it("forwards the exact methods for finance commands and strips browser cookies", async () => {
    vi.stubEnv("CORELY_SSO_PROXY_KEY", "synthetic-finance-proxy-key-only-used-for-tests");
    const upstream = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", upstream);
    const origin = CORELY_APP_ORIGIN;
    const upload = "/purchasing/vendor-bills/cli-upload";
    const receipt = "/finance-inbox/documents/cli/RECEIPT_DRAFT/receipt-1";
    const bill = "/finance-inbox/documents/cli/VENDOR_BILL/bill-1";
    const keyed = upload + "/" + "f".repeat(64);
    const allowed = [
      ["POST", upload],
      ["GET", keyed],
      ["GET", receipt + "/routing"],
      ["POST", receipt + "/routing"],
      ["POST", receipt + "/submit"],
      ["GET", bill + "/routing"],
      ["POST", bill + "/routing"],
      ["POST", bill + "/submit"],
    ];
    const headers = {
      authorization: "Bearer " + "a".repeat(43),
      "x-workspace-id": "workspace-1",
      "x-tenant-id": "tenant-1",
      "x-idempotency-key": "test-key",
      cookie: "browser-private=value",
    };
    const original = "%PDF-1.7\nSynthetic invoice";
    const form = new FormData();
    form.set("file", new Blob([original], { type: "application/pdf" }), "invoice.pdf");
    for (const [method, path] of allowed) {
      const body = path === upload ? form : undefined;
      expect(
        (await middleware(new Request(origin + "/sso/cli" + path, { method, headers, body })))
          ?.status
      ).toBe(200);
    }
    const calls = upstream.mock.calls as unknown as Array<[URL, RequestInit]>;
    expect(calls.map(([url, options]) => [options.method, url.pathname])).toEqual(allowed);
    for (const [, options] of calls) {
      const sent = new Headers(options.headers);
      expect(sent.get("cookie")).toBeNull();
      expect(sent.get("authorization")).toBe(headers.authorization);
      expect(sent.get("x-workspace-id")).toBe("workspace-1");
      expect(sent.get("x-tenant-id")).toBe("tenant-1");
      expect(sent.get("x-idempotency-key")).toBe("test-key");
    }
    const uploadOptions = calls.find(([url]) => url.pathname === upload)?.[1];
    const uploadResponse = new Response(uploadOptions?.body, { headers: uploadOptions?.headers });
    const forwarded = (await uploadResponse.formData()).get("file") as File;
    expect(forwarded.name).toBe("invoice.pdf");
    expect(forwarded.type).toBe("application/pdf");
    expect(await forwarded.text()).toBe(original);
    const denied = [
      ["GET", upload],
      ["POST", keyed],
      ["DELETE", receipt + "/routing"],
      ["GET", receipt + "/submit"],
      ["GET", receipt + "/original"],
    ];
    for (const [method, path] of denied) {
      expect(
        (await middleware(new Request(origin + "/sso/cli" + path, { method, headers })))?.status
      ).toBe(404);
    }
    expect(upstream).toHaveBeenCalledTimes(allowed.length);
  });
});
