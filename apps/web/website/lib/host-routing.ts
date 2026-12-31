import { resolveWorkspaceSlugFromHost } from "./tenant";
import { siteConfig } from "./site";
import {
  buildWebsiteRewritePath,
  isWebsiteInternalPath,
  shouldRewriteToWebsite,
} from "./website-routing";

const backofficeHosts = new Set([
  "app.corely.one",
  "admin.corely.one",
  "pos.corely.one",
  "crm.corely.one",
  "cash.corely.one",
  "freelancer.corely.one",
  "sign.corely.one",
  "localhost",
  "127.0.0.1",
  "[::1]",
]);

const websitePublicFiles = new Set([
  "/apple-touch-icon.png",
  "/comment-guide.png",
  "/favicon-16x16.png",
  "/favicon-32x32.png",
  "/favicon.ico",
  "/icon-192x192.png",
  "/icon-512x512.png",
  "/openbuk-icon.svg",
  "/placeholder.svg",
  "/robots.txt",
  "/site.webmanifest",
  "/trang.png",
]);

type Decision =
  | { kind: "next" }
  | { kind: "not-found" }
  | { kind: "rewrite" | "redirect"; pathname: string };

export function decideWebsiteRoute({
  hostname,
  pathname,
}: {
  hostname: string;
  pathname: string;
}): Decision {
  if (isWebsiteInternalPath(pathname) || /^\/_backoffice\/.*\.html$/i.test(pathname)) {
    return { kind: "not-found" };
  }
  if (
    backofficeHosts.has(hostname) ||
    hostname === new URL(siteConfig.siteUrl).hostname ||
    hostname.endsWith(".vercel.app")
  ) {
    return { kind: "next" };
  }
  if (
    pathname === "/api/support-chat" ||
    websitePublicFiles.has(pathname) ||
    /^\/(?:\.well-known|_next|_vercel|fonts)(?:\/|$)/.test(pathname)
  ) {
    return { kind: "next" };
  }
  if (/^\/(?:_backoffice|api|assets|sso|auth|sign)(?:\/|$)/.test(pathname)) {
    return { kind: "not-found" };
  }
  const workspaceSlug = resolveWorkspaceSlugFromHost(hostname);
  if (workspaceSlug) {
    const path = /^\/(?:w|sites)\/[^/]+(\/.*)?$/.exec(pathname);
    if (path) {
      return { kind: "redirect", pathname: path[1] ?? "/" };
    }
    const suffix = pathname === "/" ? "" : pathname;
    return { kind: "rewrite", pathname: `/sites/${workspaceSlug}${suffix}` };
  }
  if (hostname === siteConfig.rootDomain && pathname.startsWith("/w/")) {
    return { kind: "rewrite", pathname: "/sites/" + pathname.slice(3) };
  }
  if (shouldRewriteToWebsite({ pathname, isWebsiteHost: true })) {
    return { kind: "rewrite", pathname: buildWebsiteRewritePath(pathname) };
  }
  return { kind: "not-found" };
}
