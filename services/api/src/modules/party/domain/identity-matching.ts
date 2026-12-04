import type { IdentityMergeRecord } from "@corely/contracts";

export const normalizeIdentityEmail = (value: string) => value.trim().toLowerCase();
export function normalizeIdentityPhone(value: string) {
  const digits = value.replace(/[^0-9]/g, "");
  const normalized = value.trim().startsWith("00") ? digits.slice(2) : digits;
  return normalized.length >= 7 ? normalized : null;
}
export function normalizeIdentityDomain(value: string | null | undefined) {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value.includes("://") ? value : "https://" + value);
    if (!["http:", "https:"].includes(url.protocol)) {
      return null;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") && !/^[0-9.]+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}
export function duplicateEvidence(a: IdentityMergeRecord, b: IdentityMergeRecord) {
  if (a.kind !== b.kind || a.id === b.id) {
    return [];
  }
  const emails = new Set(
    a.contacts
      .filter((c) => c.type === "EMAIL")
      .map((c) => normalizeIdentityEmail(c.value))
      .filter(Boolean)
  );
  const phones = new Set(
    a.contacts
      .filter((c) => c.type === "PHONE")
      .map((c) => normalizeIdentityPhone(c.value))
      .filter(Boolean)
  );
  const result: ("email" | "phone" | "domain")[] = [];
  if (b.contacts.some((c) => c.type === "EMAIL" && emails.has(normalizeIdentityEmail(c.value)))) {
    result.push("email");
  }
  if (b.contacts.some((c) => c.type === "PHONE" && phones.has(normalizeIdentityPhone(c.value)))) {
    result.push("phone");
  }
  const domain = normalizeIdentityDomain(a.values.website);
  if (a.kind === "ORGANIZATION" && domain && domain === normalizeIdentityDomain(b.values.website)) {
    result.push("domain");
  }
  return result;
}
