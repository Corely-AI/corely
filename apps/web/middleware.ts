import { NextResponse, type NextRequest } from "next/server";
import proxyBackofficeRequest from "./backoffice-proxy";
import { decideWebsiteRoute } from "@website/lib/host-routing";

export default async function middleware(request: NextRequest) {
  const proxied = await proxyBackofficeRequest(request);
  if (proxied) {
    return proxied;
  }

  const url = new URL(request.url);
  const route = decideWebsiteRoute({
    hostname: url.hostname,
    pathname: url.pathname,
  });
  if (route.kind === "next") {
    return NextResponse.next();
  }
  if (route.kind === "not-found") {
    return new NextResponse(null, { status: 404 });
  }

  url.pathname = route.pathname;
  return route.kind === "redirect" ? NextResponse.redirect(url) : NextResponse.rewrite(url);
}

export const config = {
  runtime: "nodejs",
  matcher: "/:path*",
};
