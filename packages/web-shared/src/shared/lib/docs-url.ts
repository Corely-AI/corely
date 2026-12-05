const DOCS_ROOT_URL = "https://docs.corely.one/";

function normalizeLocale(locale?: string | null): string {
  if (locale && locale.trim().length > 0) {
    return locale.toLowerCase().split("-")[0];
  }

  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language.toLowerCase().split("-")[0];
  }

  return "en";
}

export function getDocsBaseUrl(locale?: string | null): string {
  const normalizedLocale = normalizeLocale(locale);

  if (normalizedLocale === "de") {
    return `${DOCS_ROOT_URL}de/`;
  }

  if (normalizedLocale === "vi") {
    return `${DOCS_ROOT_URL}vi/`;
  }

  return DOCS_ROOT_URL;
}

/** Open the guide for the current Accounting task from the app's Docs link. */
export function getDocsUrlForPath(pathname: string, locale?: string | null): string {
  const base = getDocsBaseUrl(locale);
  if (!/^\/accounting(?:\/|$)/.test(pathname)) {
    return base;
  }
  if (/^\/accounting\/journal-entries(?:\/|$)/.test(pathname)) {
    return `${base}accounting/post-a-journal-entry`;
  }
  if (/^\/accounting\/(?:reports|periods)(?:\/|$)/.test(pathname)) {
    return `${base}accounting/run-a-trial-balance`;
  }
  return `${base}accounting/set-up-accounting`;
}
