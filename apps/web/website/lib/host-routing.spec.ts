import { describe, expect, it } from "vitest";
import { decideWebsiteRoute } from "./host-routing";

describe("routing published websites on the Backoffice deployment", () => {
  it.each([
    "/",
    "/auth/login",
    "/openbuk/app/overview",
    "/sites/acme/main/contact",
    "/w/acme/coaching/service",
    "/api/support-chat",
  ])("passes %s through to the consolidated host", (pathname) => {
    expect(decideWebsiteRoute({ hostname: "app.corely.one", pathname })).toEqual({ kind: "next" });
  });

  it("preserves workspace subdomains and connected custom domains", () => {
    expect(decideWebsiteRoute({ hostname: "acme.my.corely.one", pathname: "/about" })).toEqual({
      kind: "rewrite",
      pathname: "/sites/acme/about",
    });
    expect(decideWebsiteRoute({ hostname: "acme.example.invalid", pathname: "/" })).toEqual({
      kind: "rewrite",
      pathname: "/site-render",
    });
  });

  it("keeps a file-like page on its connected website", () => {
    expect(
      decideWebsiteRoute({ hostname: "acme.example.invalid", pathname: "/calendar.v2" })
    ).toEqual({ kind: "rewrite", pathname: "/site-render/calendar.v2" });
  });

  it.each(["/robots.txt", "/trang.png", "/.well-known/verification.txt"])(
    "passes website assets and verification files through with %s",
    (pathname) => {
      expect(decideWebsiteRoute({ hostname: "acme.example.invalid", pathname })).toEqual({
        kind: "next",
      });
    }
  );

  it("denies direct navigation to the internal renderer and preserves Vercel preview routing", () => {
    expect(
      decideWebsiteRoute({ hostname: "app.corely.one", pathname: "/site-render/about" })
    ).toEqual({
      kind: "not-found",
    });
    expect(
      decideWebsiteRoute({
        hostname: "app.corely.one",
        pathname: "/_backoffice/sign/receive.html",
      })
    ).toEqual({ kind: "not-found" });
    expect(decideWebsiteRoute({ hostname: "preview.vercel.app", pathname: "/" })).toEqual({
      kind: "next",
    });
  });
  it.each(["/auth/login", "/sso/authorize", "/sign/receive", "/cms"])(
    "keeps %s off connected website domains",
    (pathname) => {
      expect(decideWebsiteRoute({ hostname: "acme.example.invalid", pathname })).toEqual({
        kind: "not-found",
      });
    }
  );
});
