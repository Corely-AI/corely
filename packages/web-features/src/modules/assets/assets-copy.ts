import { resolveCorelyLocale } from "@corely/contracts";
import messages from "./locales/assets-copy.json";

export type AssetsCopy = typeof messages.en;
/** English, German and Vietnamese are translated; other locales fall back to English. */
const catalogs: Partial<Record<string, AssetsCopy>> = messages;

export function assetsCopy(locale: string | undefined): AssetsCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

export type AssetsErrorKind =
  | "invalid"
  | "denied"
  | "notFound"
  | "conflict"
  | "duplicateTag"
  | "duplicateSerial"
  | "archivedConflict"
  | "documentLimit"
  | "inCustody"
  | "custodianUnavailable"
  | "requestUnavailable"
  | "invalidTime"
  | "notAssignable"
  | "dateChanged"
  | "tasksUnavailable"
  | "billUnavailable"
  | "custodyLimit"
  | "equipmentLimit"
  | "ambiguousIdentifier"
  | "failed";

export function statusOf(error: unknown): number {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : 0;
}

function codeOf(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return "";
  }
  const record = error as { code?: unknown; body?: { code?: unknown }; data?: { code?: unknown } };
  const code = record.code ?? record.body?.code ?? record.data?.code;
  return typeof code === "string" ? code : "";
}

const custodyKinds: Partial<Record<string, AssetsErrorKind>> = {
  "Assets:EQUIPMENT_IN_CUSTODY": "inCustody",
  "Assets:CUSTODIAN_UNAVAILABLE": "custodianUnavailable",
  "Assets:REQUEST_UNAVAILABLE": "requestUnavailable",
  "Assets:INVALID_EFFECTIVE_TIME": "invalidTime",
  "Assets:EQUIPMENT_NOT_ASSIGNABLE": "notAssignable",
  "Assets:DUE_DATE_CHANGED": "dateChanged",
  "Assets:TASKS_UNAVAILABLE": "tasksUnavailable",
  "Assets:BILL_UNAVAILABLE": "billUnavailable",
  "Assets:CUSTODY_LIMIT_EXCEEDED": "custodyLimit",
};

/** Maps an API failure to a localized state; 401/403 and 404 clear protected content. */
export function commandErrorKind(error: unknown): AssetsErrorKind {
  const status = statusOf(error);
  const code = codeOf(error);
  if (code === "Assets:DUPLICATE_ASSET_TAG") {
    return "duplicateTag";
  }
  if (code === "Assets:DUPLICATE_SERIAL_NUMBER") {
    return "duplicateSerial";
  }
  if (code === "Assets:EQUIPMENT_ARCHIVED") {
    return "archivedConflict";
  }
  if (code === "Assets:LIMIT_EXCEEDED" || code === "Assets:DOCUMENT_LIMIT_EXCEEDED") {
    return "documentLimit";
  }
  const custodyKind = custodyKinds[code];
  if (custodyKind) {
    return custodyKind;
  }
  if (code === "Assets:EQUIPMENT_LIMIT_EXCEEDED") {
    return "equipmentLimit";
  }
  if (code === "Assets:AMBIGUOUS_IDENTIFIER") {
    return "ambiguousIdentifier";
  }
  return status === 400
    ? "invalid"
    : status === 401 || status === 403
      ? "denied"
      : status === 404
        ? "notFound"
        : status === 409
          ? "conflict"
          : "failed";
}

export function formatCivilDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`)
  );
}

export function formatInstant(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value)
  );
}
