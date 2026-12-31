import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicBookingUrl, getPublicRentalUrl, getPublicWebsiteUrl } from "./public-urls";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("public URLs from Backoffice", () => {
  it("keeps the production workspace subdomain for Booking and Rentals with no root override", () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_PUBLIC_WEB_BASE_URL", undefined);
    vi.stubEnv("VITE_PUBLIC_ROOT_DOMAIN", undefined);

    expect(getPublicBookingUrl("intro", "acme")).toBe("https://acme.my.corely.one/book/intro");
    expect(getPublicRentalUrl("cabin", "acme")).toBe("https://acme.my.corely.one/rentals/cabin");
  });

  it.each(["http://localhost:3001", "http://127.0.0.1:8082", "https://public.example.invalid"])(
    "keeps explicit Booking and Rental bases at %s without a root override",
    (origin) => {
      vi.stubEnv("PROD", true);
      vi.stubEnv("DEV", false);
      vi.stubEnv("VITE_PUBLIC_WEB_BASE_URL", origin);
      vi.stubEnv("VITE_PUBLIC_ROOT_DOMAIN", undefined);

      expect(getPublicBookingUrl("intro", "acme")).toBe(`${origin}/w/acme/book/intro`);
      expect(getPublicRentalUrl("cabin", "acme")).toBe(`${origin}/w/acme/rentals/cabin`);
    }
  );

  it("uses a workspace subdomain when the explicit base matches the configured root", () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_PUBLIC_WEB_BASE_URL", "https://public.example.invalid");
    vi.stubEnv("VITE_PUBLIC_ROOT_DOMAIN", "public.example.invalid");

    expect(getPublicBookingUrl("intro", "acme")).toBe(
      "https://acme.public.example.invalid/book/intro"
    );
    expect(getPublicRentalUrl("cabin", "acme")).toBe(
      "https://acme.public.example.invalid/rentals/cabin"
    );
  });

  it("uses the current loopback origin for the locally built combined host", () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_WEBSITE_RUNTIME_BASE_URL", undefined);
    vi.stubGlobal("location", { hostname: "127.0.0.1", origin: "http://127.0.0.1:8080" });

    expect(
      getPublicWebsiteUrl({ workspaceSlug: "acme", websiteSlug: "main", isDefault: true })
    ).toBe("http://127.0.0.1:8080/sites/acme");
  });

  it("keeps the explicit website runtime override on loopback", () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_WEBSITE_RUNTIME_BASE_URL", "https://preview.example.invalid");
    vi.stubGlobal("location", { hostname: "localhost", origin: "http://localhost:8080" });

    expect(
      getPublicWebsiteUrl({ workspaceSlug: "acme", websiteSlug: "main", isDefault: true })
    ).toBe("https://preview.example.invalid/sites/acme");
  });
});
