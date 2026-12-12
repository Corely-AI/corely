import { resolveCorelyLocale, type ShiftConflict } from "@corely/contracts";
import messages from "./locales/coverage-copy.json";

export type CoverageCopy = typeof messages.en;
const catalogs: Partial<Record<string, CoverageCopy>> = messages;

export function coverageCopy(locale: string | undefined): CoverageCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

/** Replaces `{name}` tokens. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}

/** Localized, neutral explanation of a conflict code (never an absence reason). */
export function conflictText(t: CoverageCopy, conflict: ShiftConflict, periodId: string): string {
  if (
    conflict.code === "OVERLAP" &&
    conflict.source.periodId &&
    conflict.source.periodId !== periodId
  ) {
    return t.conflictOVERLAP_OTHER_ROSTER;
  }
  const key = `conflict${conflict.code}` as const;
  return t[key];
}

/** Compact local range such as "Mon, 7 Dec 15:00–16:00" in the roster timezone. */
export function formatRange(
  startAt: string,
  endAt: string,
  locale: string,
  timezone: string
): string {
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timezone,
  });
  const timeOptions: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  };
  const time = new Intl.DateTimeFormat(locale, timeOptions);
  const start = new Date(startAt);
  const end = new Date(endAt);
  const offsetTime = new Intl.DateTimeFormat(locale, {
    ...timeOptions,
    timeZoneName: "shortOffset",
  });
  const offset = (date: Date) =>
    offsetTime.formatToParts(date).find((part) => part.type === "timeZoneName")?.value;
  const rangeTime = offset(start) === offset(end) ? time : offsetTime;
  const sameDay = day.format(start) === day.format(end);
  return sameDay
    ? `${day.format(start)} ${rangeTime.format(start)}–${rangeTime.format(end)}`
    : `${day.format(start)} ${rangeTime.format(start)} – ${day.format(end)} ${rangeTime.format(end)}`;
}

export type AssignmentRejection = {
  code: "Shifts:ASSIGNMENT_BLOCKED" | "Shifts:WARNINGS_UNACKNOWLEDGED";
  conflicts: ShiftConflict[];
};

/** Reads the conflict list from a rejected assignment (HTTP 409 problem details). */
export function assignmentRejection(error: unknown): AssignmentRejection | null {
  if (typeof error !== "object" || error === null || !("body" in error)) {
    return null;
  }
  const body = (error as { body?: unknown }).body;
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const { code, data } = body as { code?: unknown; data?: { conflicts?: unknown } };
  if (
    (code === "Shifts:ASSIGNMENT_BLOCKED" || code === "Shifts:WARNINGS_UNACKNOWLEDGED") &&
    Array.isArray(data?.conflicts)
  ) {
    return { code, conflicts: data.conflicts as ShiftConflict[] };
  }
  return null;
}

/** True for a stale working-draft version (the client must reload and re-check). */
export function isStaleVersion(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const { status, body } = error as { status?: unknown; body?: { code?: unknown } };
  return Number(status) === 409 && (!body || body.code === "Shifts:STALE_VERSION");
}
