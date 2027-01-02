import { proxySigningRequest } from "@corely/web-shared/server/signing-proxy";

const CORELY_APP_ORIGIN = "https://app.corely.one";
const CORELY_API_ORIGIN = "https://api.corely.one";

export const config = {
  runtime: "nodejs",
  matcher: [
    "/api/signing/:path*",
    "/sso/cli/:path*",
    "/sso/authorize",
    "/sso/context",
    "/sso/login",
    "/sso/email-code/request",
    "/sso/email-code/verify",
    "/sso/cancel",
  ],
};

const requestHeaders = ["accept", "authorization", "content-type", "cookie", "origin"];
// CLI CRM traffic: plain path segments only (no dots or escapes), so it cannot leave /crm.
// The API still requires a CLI session, workspace selection, permissions and app entitlement.
// For expense receipts only the collection route is forwarded: upload and list.
const cliResourcePath =
  /^\/sso\/cli(\/crm(?:\/[A-Za-z0-9_-]{1,128}){1,6}|\/expense-receipts|\/finance-inbox)$/;
const cliReceiptsPath = "/expense-receipts";
const cliFinanceDocumentPath =
  /^\/finance\/documents(?:\/(supplier|expense|claim|invoice)\/([A-Za-z0-9][A-Za-z0-9._:-]{0,199})(?:\/files\/[A-Za-z0-9][A-Za-z0-9._:-]{0,199})?)?$/;
const cliFinanceHistoryPath =
  /^\/finance\/documents\/(supplier|claim)\/[A-Za-z0-9][A-Za-z0-9._:-]{0,199}\/history$/;
const cliFinanceSupportingPath =
  /^\/finance\/documents\/(supplier|expense)\/[A-Za-z0-9][A-Za-z0-9._:-]{0,199}\/supporting-files$/;
const cliFinanceExportRoot = "/purchasing/vendor-bill-exports";
const cliFinanceExportPath = new RegExp(`^${cliFinanceExportRoot}(?:/[a-f0-9]{64}/archive)?$`);
const cliFinanceRegisterPath = "/finance-inbox/register";
const cliFinanceInboxPath = "/finance-inbox";
const cliFinanceRoot = "/finance/cli/payment-batches";
const cliBatchId = "[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}";
const cliFinanceDetail = new RegExp(`^${cliFinanceRoot}/${cliBatchId}$`);
const cliFinanceConfirm = new RegExp(`^${cliFinanceRoot}/${cliBatchId}/reconciliation/confirm$`);

const cliSupplierUpload = "/purchasing/vendor-bills/cli-upload";
const cliSupplierRecovery = new RegExp("^/purchasing/vendor-bills/cli-upload/[a-f0-9]{64}$");
const cliFinanceRouting = new RegExp(
  "^/finance-inbox/documents/cli/(?:VENDOR_BILL|RECEIPT_DRAFT)/[A-Za-z0-9_-]{1,160}/(routing|submit)$"
);

// CLI classes traffic: exact teaching routes for each method. Billing settings, billing runs,
// month locks, enrolment billing plans, invoice generation and applications are not forwarded.
const cliClassesId = "[A-Za-z0-9][A-Za-z0-9_-]{0,127}";
const cliClassesRoutes = Object.fromEntries(
  Object.entries({
    GET: [
      `(?:programs|class-groups|sessions)(?:/${cliClassesId})?`,
      "enrollments",
      `class-groups/${cliClassesId}/(?:team|milestones|outcomes-summary|resources)`,
      `sessions/${cliClassesId}/attendance`,
    ],
    POST: [
      "programs|class-groups|sessions|sessions/recurring|enrollments",
      `programs/${cliClassesId}/create-cohort`,
      `class-groups/${cliClassesId}/(?:lifecycle|milestones|resources|sessions/generate)`,
    ],
    PATCH: [`(?:programs|class-groups|sessions|enrollments|milestones|resources)/${cliClassesId}`],
    PUT: [
      `programs/${cliClassesId}/(?:session-templates|milestone-templates)`,
      `class-groups/${cliClassesId}/(?:team|resources/reorder)`,
      `sessions/${cliClassesId}/attendance`,
      `milestones/${cliClassesId}/completions/${cliClassesId}`,
    ],
    DELETE: [`(?:programs|milestones|resources)/${cliClassesId}`],
  }).map(([method, paths]) => [method, new RegExp(`^/classes/(?:${paths.join("|")})$`)])
);

// Students are customer records with the student role. Only the student routes are forwarded;
// every other customer route stays in the web app.
const cliStudentRoutes = {
  GET: new RegExp(`^/customers/students(?:/${cliClassesId})?$`),
  POST: /^\/customers\/students$/,
  PATCH: new RegExp(`^/customers/students/${cliClassesId}$`),
};
const cliClassesRoots = ["/classes", "/customers"];

/** @param {string} path @param {string} method */
function includeCliClassesRoute(path, method) {
  return [cliClassesRoutes, cliStudentRoutes].some(
    (routes) => Object.hasOwn(routes, method) && routes[method].test(path)
  );
}

/** @param {string} path @param {string} method */
function includeCliFinanceRoute(path, method) {
  const isBatchRequest =
    (method === "GET" && (path === cliFinanceRoot || cliFinanceDetail.test(path))) ||
    (method === "POST" &&
      (path === cliFinanceRoot ||
        path === `${cliFinanceRoot}/preview` ||
        cliFinanceConfirm.test(path)));
  if (isBatchRequest) {
    return true;
  }
  if (path === cliSupplierUpload) {
    return method === "POST";
  }
  if (cliSupplierRecovery.test(path)) {
    return method === "GET";
  }
  const action = cliFinanceRouting.exec(path)?.[1];
  return action === "submit"
    ? method === "POST"
    : action === "routing" && ["GET", "POST"].includes(method);
}
// CRM AI routes call the model synchronously, so they get a longer upstream timeout.
const cliCrmAiPath =
  /^\/crm\/(?:deals\/[A-Za-z0-9_-]+\/ai\/|activities\/ai\/|comms\/ai\/|workspaces\/[A-Za-z0-9_-]+\/channel-templates\/ai\/)/;
const upstreamTimeoutMs = 10_000;
// Used for receipt uploads and finance confirmations that can update multiple owner records.
const aiUpstreamTimeoutMs = 55_000;
const responseHeaders = [
  "content-security-policy",
  "content-type",
  "location",
  "pragma",
  "x-content-type-options",
  "x-frame-options",
];

/** @param {string} path @param {string} method */
function includeCliRegisterRoute(path, method) {
  return (
    (method === "GET" &&
      (path === cliFinanceRegisterPath ||
        cliFinanceDocumentPath.test(path) ||
        cliFinanceHistoryPath.test(path))) ||
    (method === "POST" && (cliFinanceSupportingPath.test(path) || cliFinanceExportPath.test(path)))
  );
}

/**
 * @param {Request} request
 * @returns {Promise<Response | undefined>}
 */
export default async function middleware(request) {
  const url = new URL(request.url);
  const signingAction = /^\/api\/signing\/([^/]+)$/.exec(url.pathname)?.[1];
  if (signingAction && url.origin === CORELY_APP_ORIGIN) {
    return proxySigningRequest(request, signingAction, {
      publicOrigin: CORELY_APP_ORIGIN,
      apiBaseUrl: CORELY_API_ORIGIN,
    });
  }
  if (
    url.origin !== CORELY_APP_ORIGIN ||
    !(url.pathname.startsWith("/sso/cli/") || config.matcher.includes(url.pathname))
  ) {
    return;
  }

  const headers = new Headers({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
  const proxyKey = process.env.CORELY_SSO_PROXY_KEY;
  if (!proxyKey || proxyKey.length < 32) {
    return new Response(null, { status: 503, headers });
  }

  const forwarded = new Headers({
    "x-corely-sso-origin": CORELY_APP_ORIGIN,
    "x-corely-sso-proxy-key": proxyKey,
  });
  const isCli = url.pathname.startsWith("/sso/cli/");
  const cliPath = url.pathname.slice("/sso/cli".length);
  const financeRegisterRoute = isCli && includeCliRegisterRoute(cliPath, request.method);
  const financePath =
    isCli && (financeRegisterRoute || includeCliFinanceRoute(cliPath, request.method))
      ? cliPath
      : undefined;
  const isFinanceNamespace =
    cliPath.startsWith("/finance/") ||
    cliPath.startsWith("/finance-inbox/documents/cli/") ||
    [cliSupplierUpload, cliFinanceRegisterPath, cliFinanceExportRoot].some(
      (path) => cliPath === path || cliPath.startsWith(path + "/")
    );
  if (isCli && isFinanceNamespace && !financePath) {
    return new Response(null, { status: 404, headers });
  }
  const classesPath =
    isCli && includeCliClassesRoute(cliPath, request.method) ? cliPath : undefined;
  const isClassesNamespace = cliClassesRoots.some(
    (root) => cliPath === root || cliPath.startsWith(root + "/")
  );
  if (isCli && isClassesNamespace && !classesPath) {
    return new Response(null, { status: 404, headers });
  }
  const resourceRoute = financePath ?? classesPath ?? cliResourcePath.exec(url.pathname)?.[1];
  if (resourceRoute === cliFinanceInboxPath && request.method !== "GET") {
    headers.set("allow", "GET");
    return new Response(null, { status: 405, headers });
  }
  const slowRoute =
    financePath?.endsWith("/reconciliation/confirm") ||
    (financeRegisterRoute ||
    resourceRoute === cliReceiptsPath ||
    resourceRoute === cliSupplierUpload
      ? request.method === "POST"
      : resourceRoute !== undefined && cliCrmAiPath.test(resourceRoute));
  const forwardedHeaders = resourceRoute
    ? [
        "accept",
        "authorization",
        "content-type",
        "x-idempotency-key",
        "x-tenant-id",
        "x-workspace-id",
      ]
    : requestHeaders;
  for (const name of forwardedHeaders) {
    const value = request.headers.get(name);
    if (value !== null) {
      forwarded.set(name, value);
    }
  }

  const target = new URL(CORELY_API_ORIGIN);
  target.pathname = resourceRoute ?? url.pathname;
  target.search = url.search;
  /** @type {RequestInit & { duplex: "half" }} */
  const options = {
    method: request.method,
    headers: forwarded,
    body: request.body,
    duplex: "half",
    redirect: "manual",
    signal: AbortSignal.any([
      request.signal,
      AbortSignal.timeout(slowRoute ? aiUpstreamTimeoutMs : upstreamTimeoutMs),
    ]),
  };
  try {
    const upstream = await fetch(target, options);
    for (const name of responseHeaders) {
      const value = upstream.headers.get(name);
      if (value !== null) {
        headers.set(name, value);
      }
    }
    // The API may relax the default only to same-origin, which its CLI consent page needs so
    // the browser keeps the Origin header on the form's own POST. Other values stay no-referrer.
    if (upstream.headers.get("referrer-policy") === "same-origin") {
      headers.set("referrer-policy", "same-origin");
    }
    for (const cookie of upstream.headers.getSetCookie()) {
      headers.append("set-cookie", cookie);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response(null, { status: 502, headers });
  }
}
