import { resolveCorelyLocale, type InitiativePerson, type TaskCounts } from "@corely/contracts";
import messages from "./locales/initiatives-copy.json";

export type InitiativesCopy = typeof messages.en;
/** English, German and Vietnamese are translated; other locales fall back to English. */
const catalogs: Partial<Record<string, InitiativesCopy>> = messages;

export function initiativesCopy(locale: string | undefined): InitiativesCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

export type InitiativesErrorKind =
  | "invalid"
  | "denied"
  | "changeDenied"
  | "notFound"
  | "conflict"
  | "closed"
  | "staffUnavailable"
  | "limit"
  | "milestoneMissing"
  | "milestoneLimit"
  | "taskUnavailable"
  | "taskLinked"
  | "taskLimit"
  | "taskDenied"
  | "failed"
  | "loadError";

export function statusOf(error: unknown): number {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : 0;
}

function codeOf(error: unknown): unknown {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const record = error as { code?: unknown; body?: { code?: unknown }; data?: { code?: unknown } };
  return record.code ?? record.body?.code ?? record.data?.code;
}

const codeKinds: Partial<Record<string, InitiativesErrorKind>> = {
  "Initiatives:INITIATIVE_ARCHIVED": "closed",
  "Initiatives:INITIATIVE_COMPLETED": "closed",
  "Initiatives:STAFF_UNAVAILABLE": "staffUnavailable",
  "Initiatives:INITIATIVE_LIMIT_EXCEEDED": "limit",
  "Initiatives:MILESTONE_NOT_FOUND": "milestoneMissing",
  "Initiatives:MILESTONE_LIMIT_EXCEEDED": "milestoneLimit",
  "Initiatives:TASK_UNAVAILABLE": "taskUnavailable",
  "Initiatives:TASK_ALREADY_LINKED": "taskLinked",
  "Initiatives:TASK_LINK_LIMIT_EXCEEDED": "taskLimit",
  "Initiatives:TASK_CREATION_DENIED": "taskDenied",
};
const statusKinds: Partial<Record<number, InitiativesErrorKind>> = {
  400: "invalid",
  401: "denied",
  403: "denied",
  404: "notFound",
  409: "conflict",
};

/** Maps an API failure to a localized message key. */
export function errorKind(error: unknown): InitiativesErrorKind {
  return codeKinds[String(codeOf(error))] ?? statusKinds[statusOf(error)] ?? "failed";
}

export function personName(t: InitiativesCopy, person: InitiativePerson | undefined): string {
  if (!person?.displayName) {
    return t.unknownPerson;
  }
  return person.archived ? `${person.displayName} (${t.formerStaff})` : person.displayName;
}

export function formatCivilDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`)
  );
}

export function countsText(t: InitiativesCopy, counts: TaskCounts): string {
  return `${t.openState}: ${counts.open} · ${t.overdue}: ${counts.overdue} · ${t.taskStatus.COMPLETED}: ${counts.completed}`;
}

export function formatInstant(value: string, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(value));
}
