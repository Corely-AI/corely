import { resolveCorelyLocale } from "@corely/contracts";
import messages from "./locales/learning-copy.json";

export type LearningCopy = typeof messages.en;
const catalogs: Partial<Record<string, LearningCopy>> = messages;

export function learningCopy(locale: string | undefined): LearningCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

export type LearningErrorKind =
  | "invalid"
  | "denied"
  | "notFound"
  | "conflict"
  | "archivedConflict"
  | "notDraft"
  | "needsStep"
  | "duplicateStep"
  | "stepChanged"
  | "procedureNotPublished"
  | "ownerNotAllowed"
  | "pathLimit"
  | "assignmentWithdrawn"
  | "assignmentCompleted"
  | "stepsOutstanding"
  | "stepUnavailableAttest"
  | "versionChanged"
  | "pathNotPublished"
  | "staffNotAvailable"
  | "assignmentLimit"
  | "reviewerNotAvailable"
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

const ruleKinds: Partial<Record<string, LearningErrorKind>> = {
  "Learning:PATH_ARCHIVED": "archivedConflict",
  "Learning:PATH_NOT_DRAFT": "notDraft",
  "Learning:PATH_NEEDS_STEP": "needsStep",
  "Learning:DUPLICATE_STEP": "duplicateStep",
  "Learning:STEP_CHANGED": "stepChanged",
  "Learning:STEP_NOT_FOUND": "conflict",
  "Learning:PROCEDURE_NOT_PUBLISHED": "procedureNotPublished",
  "Learning:OWNER_NOT_ALLOWED": "ownerNotAllowed",
  "Learning:PATH_LIMIT_REACHED": "pathLimit",
  "Learning:ASSIGNMENT_WITHDRAWN": "assignmentWithdrawn",
  "Learning:ASSIGNMENT_COMPLETED": "assignmentCompleted",
  "Learning:STEPS_OUTSTANDING": "stepsOutstanding",
  "Learning:STEP_UNAVAILABLE": "stepUnavailableAttest",
  "Learning:PROCEDURE_VERSION_CHANGED": "versionChanged",
  "Learning:PATH_NOT_PUBLISHED": "pathNotPublished",
  "Learning:STAFF_NOT_AVAILABLE": "staffNotAvailable",
  "Learning:ASSIGNMENT_LIMIT_REACHED": "assignmentLimit",
  "Learning:REVIEWER_NOT_AVAILABLE": "reviewerNotAvailable",
};

/** Maps an API failure to a localized state; 401/403 and 404 clear protected content. */
export function commandErrorKind(error: unknown): LearningErrorKind {
  const status = statusOf(error);
  const ruleKind = ruleKinds[codeOf(error)];
  if (ruleKind) {
    return ruleKind;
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

export function formatInstant(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value)
  );
}

/** A calendar date (`YYYY-MM-DD`) in the reader's locale, without shifting it across timezones. */
export function formatDay(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${value}T00:00:00.000Z`)
  );
}

/** Fills `{name}` placeholders of a copy string. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}
