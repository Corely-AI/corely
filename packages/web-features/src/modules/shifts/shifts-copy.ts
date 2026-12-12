import { resolveCorelyLocale } from "@corely/contracts";
import messages from "./locales/shifts-copy.json";

export type ShiftsCopy = typeof messages.en;
const catalogs: Partial<Record<string, ShiftsCopy>> = messages;

export function shiftsCopy(locale: string | undefined): ShiftsCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

export type ShiftsErrorKind = "invalid" | "denied" | "notFound" | "conflict" | "failed" | "error";

export function statusOf(error: unknown): number {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : 0;
}

/** Maps an API failure to a localized state; 401/403 and 404 clear protected content. */
export function commandErrorKind(error: unknown): ShiftsErrorKind {
  const status = statusOf(error);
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

/** Civil dates from `start` to `end` inclusive (no timezone conversion). */
export function civilDates(start: string, end: string): string[] {
  const dates: string[] = [];
  for (
    let day = Date.parse(`${start}T00:00:00Z`);
    day <= Date.parse(`${end}T00:00:00Z`) && dates.length < 62;
    day += 86_400_000
  ) {
    dates.push(new Date(day).toISOString().slice(0, 10));
  }
  return dates;
}

export function formatCivilDate(date: string, locale: string, weekday = true): string {
  return new Intl.DateTimeFormat(locale, {
    ...(weekday ? { weekday: "short" } : {}),
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function formatInstant(value: string, locale: string, timezone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timezone ? { timeZone: timezone } : {}),
  }).format(new Date(value));
}
