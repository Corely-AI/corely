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
const cliFinanceExportPath = /^\/purchasing\/vendor-bill-exports(?:\/[a-f0-9]{64}\/archive)?$/;
const cliFinanceInboxPath = "/finance-inbox";
const cliSupplierUpload = "/purchasing/vendor-bills/cli-upload";
const cliSupplierRecovery = new RegExp("^/purchasing/vendor-bills/cli-upload/[a-f0-9]{64}$");
const cliFinanceRouting = new RegExp(
  "^/finance-inbox/documents/cli/(?:VENDOR_BILL|RECEIPT_DRAFT)/[A-Za-z0-9_-]{1,160}/(routing|submit)$"
);

/** @param {string} path @param {string} method */
function includeCliFinanceRoute(path, method) {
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
// Also used for receipt uploads, which carry a file of up to 2 MiB.
const aiUpstreamTimeoutMs = 55_000;
const responseHeaders = [
  "content-security-policy",
  "content-type",
  "location",
  "pragma",
  "x-content-type-options",
  "x-frame-options",
];

/** @param {string} pathname @param {string} method */
function financeCliResource(pathname, method) {
  if (!pathname.startsWith("/sso/cli/")) {
    return;
  }
  const path = pathname.slice("/sso/cli".length);
  if (
    method === "GET" &&
    (path === "/finance-inbox/register" ||
      cliFinanceDocumentPath.test(path) ||
      cliFinanceHistoryPath.test(path))
  ) {
    return path;
  }
  if (
    method === "POST" &&
    (cliFinanceSupportingPath.test(path) || cliFinanceExportPath.test(path))
  ) {
    return path;
  }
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
  const financeRoute = financeCliResource(url.pathname, request.method);
  const cliPath = url.pathname.slice("/sso/cli".length);
  const financePath =
    url.pathname.startsWith("/sso/cli/") && includeCliFinanceRoute(cliPath, request.method)
      ? cliPath
      : undefined;
  const isFinanceNamespace =
    cliPath === cliSupplierUpload ||
    cliPath.startsWith(cliSupplierUpload + "/") ||
    cliPath.startsWith("/finance-inbox/documents/cli/");
  if (isFinanceNamespace && !financePath) {
    return new Response(null, { status: 404, headers });
  }
  const resourceRoute = financeRoute ?? financePath ?? cliResourcePath.exec(url.pathname)?.[1];
  if (resourceRoute === cliFinanceInboxPath && request.method !== "GET") {
    headers.set("allow", "GET");
    return new Response(null, { status: 405, headers });
  }
  const slowRoute =
    financeRoute || resourceRoute === cliReceiptsPath || resourceRoute === cliSupplierUpload
      ? request.method === "POST"
      : resourceRoute !== undefined && cliCrmAiPath.test(resourceRoute);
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
