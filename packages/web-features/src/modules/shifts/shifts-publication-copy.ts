import { resolveCorelyLocale } from "@corely/contracts";
import messages from "./locales/shifts-publication-copy.json";

export type ShiftsPublicationCopy = typeof messages.en;
const catalogs: Partial<Record<string, ShiftsPublicationCopy>> = messages;

/** SHIFT-03 copy for every Corely locale; unknown locales fall back to English. */
export function shiftsPublicationCopy(locale: string | undefined): ShiftsPublicationCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

/** Replaces `{name}` placeholders. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  );
}

/** Local civil date (`YYYY-MM-DD`) of `instant` in the browser's timezone. */
export function localDate(instant: Date): string {
  const offset = instant.getTimezoneOffset() * 60_000;
  return new Date(instant.getTime() - offset).toISOString().slice(0, 10);
}

export function shiftCivilDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
