import type { TimeEntryType, TimeRecordFlag, TimeSyncError } from "@corely/contracts";

export function statusOf(error: unknown) {
  return typeof error === "object" && error !== null && "status" in error
    ? Number((error as { status: unknown }).status)
    : 0;
}

export function shiftMonth(month: string, delta: number) {
  const [year, value] = month.split("-").map(Number);
  const index = year * 12 + value - 1 + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function formatMonth(month: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
}

export function formatWorkDate(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function formatClock(instant: string, locale: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(instant));
}

export function formatDateTime(instant: string, locale: string, timeZone?: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(instant));
}

/** Hours and minutes, e.g. "7:45 h". */
export function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")} h`;
}

function offsetAt(epochMs: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(epochMs));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    value("hour"),
    value("minute"),
    value("second")
  );
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** Convert a `datetime-local` wall time in the workspace timezone to a UTC ISO instant. */
export function wallTimeToInstant(value: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const instant = guess - offsetAt(guess - offsetAt(guess, timeZone), timeZone);
  const result = new Date(instant).toISOString();
  return instantToWallTime(result, timeZone) === value ? result : null;
}

/** Inverse of wallTimeToInstant, for pre-filling `datetime-local` inputs. */
export function instantToWallTime(instant: string, timeZone: string) {
  const local = Date.parse(instant) + offsetAt(Date.parse(instant), timeZone);
  return new Date(local).toISOString().slice(0, 16);
}

/** Preserve the original precision and offset when the input still displays the stored time. */
export function correctionInstant(value: string, timeZone: string, stored?: string | null) {
  return stored && instantToWallTime(stored, timeZone) === value
    ? stored
    : wallTimeToInstant(value, timeZone);
}

export const ENTRY_TYPES: TimeEntryType[] = ["REGULAR", "BREAK", "HOLIDAY", "TIME_OFF"];

export const typeKey = (type: TimeEntryType) => `workingTime.type.${type}`;
export const flagKey = (flag: TimeRecordFlag) => `workingTime.flag.${flag}`;
export const syncErrorKey = (error: TimeSyncError) => `workingTime.syncError.${error}`;

export const flagVariant = (flag: TimeRecordFlag) =>
  flag === "crossesMidnight" ? "muted" : flag === "voided" ? "outline" : "warning";
