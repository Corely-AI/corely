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
  if (isWebsiteInternalPath(pathname)) {
    return { kind: "not-found" };
  }
  if (
    pathname.startsWith("/.well-known/") ||
    /^\/(?:_next|_vercel|_backoffice|api|assets|fonts|sso|auth)(?:\/|$)/.test(pathname) ||
    /\.[^/]+$/.test(pathname)
  ) {
    return { kind: "next" };
  }
  if (
    backofficeHosts.has(hostname) ||
    hostname === new URL(siteConfig.siteUrl).hostname ||
    hostname.endsWith(".vercel.app")
  ) {
    return { kind: "next" };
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
  if (pathname.startsWith("/w/")) {
    return { kind: "redirect", pathname: "/sites/" + pathname.slice(3) };
  }
  if (pathname === "/sites" || pathname.startsWith("/sites/")) {
    return { kind: "next" };
  }
  if (shouldRewriteToWebsite({ pathname, isWebsiteHost: true })) {
    return { kind: "rewrite", pathname: buildWebsiteRewritePath(pathname) };
  }
  return { kind: "next" };
}
