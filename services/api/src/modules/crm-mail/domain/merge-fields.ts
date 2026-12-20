import { crmMailMergeFields, type CrmMailMergeField } from "@corely/contracts";

const TOKEN = /\{\{\s*([A-Za-z]+)\s*(?:\|([^}]*))?\}\}/g;

export type MergeValues = Record<CrmMailMergeField, string | null | undefined>;

/** Merge fields used in a template that are not supported. */
export const unknownMergeFields = (template: string): string[] => {
  const unknown = new Set<string>();
  for (const match of template.matchAll(TOKEN)) {
    if (!(crmMailMergeFields as readonly string[]).includes(match[1])) {
      unknown.add(match[1]);
    }
  }
  return [...unknown];
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Replaces {{field}} and {{field|fallback}}. Values are HTML-escaped in HTML templates.
 * Line breaks are removed for subjects so a value cannot add headers.
 */
export const renderMergeFields = (
  template: string,
  values: MergeValues,
  mode: "text" | "html" | "subject"
) =>
  template.replace(TOKEN, (_whole, name: string, fallback?: string) => {
    const raw = values[name as CrmMailMergeField];
    let value = raw?.trim() ? raw : (fallback ?? "").trim();
    if (mode === "subject") {
      value = value.replace(/[\r\n]+/g, " ");
    }
    return mode === "html" ? escapeHtml(value) : value;
  });

/** Adds an unsubscribe line when the template did not place {{unsubscribeUrl}} itself. */
export const withUnsubscribeFooter = (
  body: string,
  mode: "text" | "html",
  hasPlaceholder: boolean
) => {
  if (hasPlaceholder) {
    return body;
  }
  return mode === "html"
    ? `${body}\n<p style="font-size:12px;color:#666">If you no longer want these emails, <a href="{{unsubscribeUrl}}">unsubscribe</a>.</p>`
    : `${body}\n\n--\nUnsubscribe: {{unsubscribeUrl}}`;
};

export const usesUnsubscribeUrl = (template: string) =>
  [...template.matchAll(TOKEN)].some((match) => match[1] === "unsubscribeUrl");
