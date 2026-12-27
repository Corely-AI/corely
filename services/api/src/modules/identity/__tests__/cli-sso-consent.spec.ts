import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { EnvService, validateEnv } from "@corely/config";
import { ListWorkspacesUseCase } from "../../workspaces/public";
import { CliSsoController } from "../adapters/http/cli-sso.controller";
import { SSO_COOKIES, SsoHttpSecurity } from "../adapters/http/sso-http-security";
import { configureSsoHttpTransport } from "../adapters/http/sso-http-transport";
import { SsoRegistrationService } from "../application/services/sso-registration.service";
import { SsoService } from "../application/services/sso.service";
import { SsoSessionService } from "../application/services/sso-session.service";
import { SsoCrypto } from "../infrastructure/security/sso-crypto";

const loginOrigin = "https://login.corely.test";
const appOrigin = "https://app.corely.test";
const proxyKey = "synthetic-proxy-key-384-long-enough";
const ingress = { "x-corely-sso-origin": loginOrigin, "x-corely-sso-proxy-key": proxyKey };
const requestId = "r".repeat(43);
const csrfToken = "c".repeat(43);
const centralHandle = "s".repeat(43);
const cookie = `${SSO_COOKIES.central}=${centralHandle}`;
const callbackOrigin = "http://127.0.0.1:43124";
const redirectTo = `${callbackOrigin}/auth/callback?state=example`;

describe("CLI sign-in consent for a browser that already has a session", () => {
  let app: INestApplication;
  const cliConsent = vi.fn(async (_request: string, _handle?: string, token?: string) =>
    token === undefined ? { csrfToken, callbackOrigin } : { redirectTo }
  );

  beforeEach(async () => {
    cliConsent.mockClear();
    const registrations = new SsoRegistrationService(
      new EnvService(
        validateEnv({
          DATABASE_URL: "postgresql://unused/unused",
          CORELY_SSO_ENABLED: "true",
          CORELY_CLI_AUTH_ENABLED: "true",
          CORELY_SSO_SECRET: "ab".repeat(32),
          CORELY_SSO_PROXY_KEY: proxyKey,
          CORELY_SSO_REGISTRATIONS: JSON.stringify({
            loginOrigin,
            apps: [{ key: "app-center", origin: appOrigin }],
          }),
        })
      )
    );
    const module = await Test.createTestingModule({
      controllers: [CliSsoController],
      providers: [
        { provide: SsoService, useValue: { cliConsent } },
        { provide: SsoSessionService, useValue: {} },
        { provide: ListWorkspacesUseCase, useValue: {} },
        {
          provide: SsoHttpSecurity,
          useValue: new SsoHttpSecurity(registrations, new SsoCrypto("ab".repeat(32))),
        },
      ],
    }).compile();
    app = module.createNestApplication({ bodyParser: false, logger: false });
    configureSsoHttpTransport(app);
    await app.init();
  });
  afterEach(async () => {
    await app?.close();
  });

  const submit = () =>
    request(app.getHttpServer())
      .post("/sso/cli/consent")
      .set(ingress)
      .set("Cookie", cookie)
      .type("form")
      .send({ request: requestId, csrfToken });

  it("serves the form with a referrer policy that keeps the Origin header on its own POST", async () => {
    const page = await request(app.getHttpServer())
      .get(`/sso/cli/consent?request=${requestId}`)
      .set(ingress)
      .set("Cookie", cookie)
      .expect(200);
    // Under no-referrer a browser sends `Origin: null` on the form POST below.
    expect(page.headers["referrer-policy"]).toBe("same-origin");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    // Chromium applies form-action to the redirect after the submit, so the CLI's loopback
    // listener is the one extra allowed target.
    expect(page.headers["content-security-policy"]).toBe(
      `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${callbackOrigin}; base-uri 'none'`
    );
    expect(page.text).toContain('<form method="post" action="/sso/cli/consent">');
    expect(page.text).toContain(`name="csrfToken" value="${csrfToken}"`);
    expect(cliConsent).toHaveBeenCalledWith(requestId, centralHandle);
  });

  it("does not put a stored callback that is not a loopback origin into the policy", async () => {
    cliConsent.mockResolvedValueOnce({
      csrfToken,
      callbackOrigin: "https://evil.corely.test; script-src *",
    });
    const page = await request(app.getHttpServer())
      .get(`/sso/cli/consent?request=${requestId}`)
      .set(ingress)
      .set("Cookie", cookie)
      .expect(400);
    expect(page.headers["content-security-policy"]).not.toContain("evil");
    expect(page.text).not.toContain("<form");
  });

  it("accepts the form POST when the browser sends the sign-in origin", async () => {
    const approved = await submit().set("Origin", loginOrigin).expect(303);
    expect(approved.headers.location).toBe(redirectTo);
    // The redirect leaves the sign-in origin for the CLI's loopback listener.
    expect(approved.headers["referrer-policy"]).toBe("no-referrer");
    expect(cliConsent).toHaveBeenCalledWith(requestId, centralHandle, csrfToken);
  });

  it.each([
    ["no Origin header", undefined],
    ["the opaque origin a no-referrer page sends", "null"],
    ["a foreign origin", "https://evil.corely.test"],
    ["a registered app origin other than the sign-in origin", appOrigin],
  ])("rejects the form POST with %s before reading the consent", async (_case, origin) => {
    const attempt = submit().set("Accept", "application/json");
    const rejected = await (origin === undefined ? attempt : attempt.set("Origin", origin)).expect(
      401
    );
    expect(rejected.headers["referrer-policy"]).toBe("no-referrer");
    expect(cliConsent).not.toHaveBeenCalled();
  });
});
