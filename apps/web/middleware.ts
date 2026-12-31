import { NextResponse, type NextRequest } from "next/server";
import proxyBackofficeRequest from "./backoffice-proxy";
import { decideWebsiteRoute } from "@website/lib/host-routing";

export default async function middleware(request: NextRequest) {
  const proxied = await proxyBackofficeRequest(request);
  if (proxied) {
    return proxied;
  }

  const url = new URL(request.url);
  // Next can use the listener address in request.url. Route using the HTTP host
  // just as the website resolver does.
  const host = request.headers.get("host");
  const route = decideWebsiteRoute({
    hostname: host?.replace(/:\d+$/, "").toLowerCase() ?? url.hostname,
    pathname: url.pathname,
  });
  if (route.kind === "next") {
    return NextResponse.next();
  }
  if (route.kind === "not-found") {
    return new NextResponse(null, { status: 404 });
  }

  url.pathname = route.pathname;
  if (route.kind === "redirect") {
    if (host) {
      url.port = "";
      url.host = host;
    }
    return NextResponse.redirect(url);
  }
  return NextResponse.rewrite(url);
}

export const config = {
  runtime: "nodejs",
  matcher: "/:path*",
};
