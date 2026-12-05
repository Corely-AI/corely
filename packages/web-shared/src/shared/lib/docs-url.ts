import { resolveCorelyLocale } from "@corely/contracts";

const DOCS_ROOT_URL = "https://docs.corely.one/";

export function getDocsBaseUrl(locale?: string | null): string {
  const preference =
    locale?.trim() || (typeof navigator === "undefined" ? undefined : navigator.language);
  const language = resolveCorelyLocale(preference);
  const docsLocale = language === "pt-PT" ? "pt" : language;
  return docsLocale === "en" ? DOCS_ROOT_URL : `${DOCS_ROOT_URL}${docsLocale}/`;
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
