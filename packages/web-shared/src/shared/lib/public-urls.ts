/**
 * Utilities for generating public workspace URLs in local development
 * and production environments.
 */

/**
 * Generate a public URL for a rental property.
 * In local development, uses path-based routing: /w/:workspaceSlug/rentals/:slug
 * In production, prefers subdomain routing: https://:workspaceSlug.<rootDomain>/rentals/:slug
 * Falls back to path-based routing if a root domain is not available.
 */
export function getPublicRentalUrl(propertySlug: string, workspaceSlug?: string): string {
  const configuredBaseUrl = import.meta.env.VITE_PUBLIC_WEB_BASE_URL;
  const publicWebBaseUrl =
    configuredBaseUrl || (import.meta.env.DEV ? "http://localhost:8082" : "https://my.corely.one");

  const baseUrl = new URL(publicWebBaseUrl);
  const rootDomain =
    import.meta.env.VITE_PUBLIC_ROOT_DOMAIN || (configuredBaseUrl ? undefined : baseUrl.hostname);
  const canUseSubdomain =
    import.meta.env.PROD && Boolean(workspaceSlug) && baseUrl.hostname === rootDomain;

  const origin = canUseSubdomain
    ? `${baseUrl.protocol}//${workspaceSlug}.${rootDomain}`
    : baseUrl.origin;
  const path = canUseSubdomain
    ? `/rentals/${propertySlug}`
    : workspaceSlug
      ? `/w/${workspaceSlug}/rentals/${propertySlug}`
      : `/rentals/${propertySlug}`;

  return new URL(path, origin).toString();
}

/**
 * Generate a public URL for a CMS post.
 * In local development, uses path-based routing: /w/:workspaceSlug/cms/:slug
 * In production with custom domain/subdomain, uses: /cms/:slug or /p/:slug
 */
export function getPublicCmsUrl(postSlug: string, workspaceSlug?: string): string {
  if (workspaceSlug) {
    return `/w/${workspaceSlug}/cms/${postSlug}`;
  }

  return `/p/${postSlug}`;
}

/**
 * Generate a public URL for a booking page.
 * In local development, uses path-based routing: /w/:workspaceSlug/book/:slug
 * In production, prefers subdomain routing: https://:workspaceSlug.<rootDomain>/book/:slug
 * Falls back to path-based routing if a root domain is not available.
 */
export function getPublicBookingUrl(pageSlug: string, workspaceSlug?: string): string {
  const configuredBaseUrl = import.meta.env.VITE_PUBLIC_WEB_BASE_URL;
  const publicWebBaseUrl =
    configuredBaseUrl || (import.meta.env.DEV ? "http://localhost:8082" : "https://my.corely.one");

  const baseUrl = new URL(publicWebBaseUrl);
  const rootDomain =
    import.meta.env.VITE_PUBLIC_ROOT_DOMAIN || (configuredBaseUrl ? undefined : baseUrl.hostname);
  const canUseSubdomain =
    import.meta.env.PROD && Boolean(workspaceSlug) && baseUrl.hostname === rootDomain;

  const origin = canUseSubdomain
    ? `${baseUrl.protocol}//${workspaceSlug}.${rootDomain}`
    : baseUrl.origin;
  const path = canUseSubdomain
    ? `/book/${pageSlug}`
    : workspaceSlug
      ? `/w/${workspaceSlug}/book/${pageSlug}`
      : `/book/${pageSlug}`;

  return new URL(path, origin).toString();
}

/**
 * Generate a public URL for a website page.
 * When a custom domain is provided, use it directly.
 * When no domain is provided, fall back to path-based routing:
 * - Default site root: /sites/:workspaceSlug
 * - Other pages/sites: /sites/:workspaceSlug/:websiteSlug
 *
 * Runtime host resolution:
 * - Uses `VITE_WEBSITE_RUNTIME_BASE_URL` when provided.
 * - Defaults to the consolidated Backoffice host and its workspace paths.
 */
export function getPublicWebsiteUrl(input: {
  hostname?: string | null;
  workspaceSlug?: string | null;
  websiteSlug?: string | null;
  isDefault?: boolean;
  path?: string;
}): string | null {
  const normalizedPath = input.path?.startsWith("/") ? input.path : `/${input.path ?? ""}`;
  const normalizedSlug = input.websiteSlug?.trim() ?? "";
  const slugLower = normalizedSlug.toLowerCase();
  const hasValidSlug = Boolean(normalizedSlug) && slugLower !== "undefined" && slugLower !== "null";

  if (input.hostname) {
    const origin = input.hostname.startsWith("http") ? input.hostname : `https://${input.hostname}`;
    return new URL(normalizedPath === "/" ? "/" : normalizedPath, origin).toString();
  }

  if (!input.workspaceSlug && !input.hostname) {
    return null;
  }

  const location = globalThis.location;
  const localOrigin =
    location && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
      ? location.origin
      : undefined;
  const websiteRuntimeBaseUrl =
    import.meta.env.VITE_WEBSITE_RUNTIME_BASE_URL ||
    localOrigin ||
    (import.meta.env.DEV ? "http://localhost:8080" : "https://app.corely.one");
  const baseUrl = new URL(websiteRuntimeBaseUrl);
  const rootDomain = import.meta.env.VITE_PUBLIC_ROOT_DOMAIN;
  const canUseSubdomain =
    import.meta.env.PROD &&
    baseUrl.origin !== localOrigin &&
    Boolean(input.workspaceSlug) &&
    baseUrl.hostname !== "app.corely.one" &&
    baseUrl.hostname === rootDomain;

  const origin = canUseSubdomain
    ? `${baseUrl.protocol}//${input.workspaceSlug}.${rootDomain}`
    : baseUrl.origin;
  const pathSuffix = normalizedPath === "/" ? "" : normalizedPath;

  if (!canUseSubdomain) {
    if (input.isDefault && normalizedPath === "/") {
      return new URL(`/sites/${input.workspaceSlug}`, origin).toString();
    }
    if (!hasValidSlug) {
      return null;
    }
    return new URL(
      `/sites/${input.workspaceSlug}/${normalizedSlug}${pathSuffix}`,
      origin
    ).toString();
  }

  if (input.isDefault) {
    return new URL(normalizedPath, origin).toString();
  }

  if (!hasValidSlug) {
    return null;
  }
  return new URL(`/${normalizedSlug}${pathSuffix}`, origin).toString();
}
