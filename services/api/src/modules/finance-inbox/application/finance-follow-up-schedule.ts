import type { FinanceFollowUpSettings } from "@corely/contracts";

function localParts(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    minutes: Number(value("hour")) * 60 + Number(value("minute")),
  };
}

export function localFollowUpDate(instant: Date, timeZone: string) {
  return localParts(instant, timeZone).date;
}

export function followUpDueOn(anchor: string, offsetDays: number) {
  const date = new Date(`${anchor}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

const minuteMs = 60_000;
const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

function atLocalMinute(date: string, minutes: number, timeZone: string) {
  const target = Date.parse(`${date}T00:00:00.000Z`) + minutes * minuteMs;
  let instant = new Date(target);
  let afterGap: Date | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const local = localParts(instant, timeZone);
    const localAsUtc = Date.parse(`${local.date}T00:00:00.000Z`) + local.minutes * minuteMs;
    if (localAsUtc === target) {
      return instant;
    }
    if (localAsUtc > target) {
      afterGap = instant;
    }
    instant = new Date(instant.getTime() + target - localAsUtc);
  }
  return afterGap ?? instant;
}

export function dayStartForFollowUp(date: string, timeZone: string) {
  return atLocalMinute(date, 9 * 60, timeZone);
}

export function outsideFollowUpQuietHours(instant: Date, settings: FinanceFollowUpSettings) {
  const quietHours = settings.quietHours;
  if (!quietHours) {
    return instant;
  }
  const from = minutesOf(quietHours.from);
  const until = minutesOf(quietHours.until);
  // Reevaluate at the adjusted instant because a local clock change can alter the wall time.
  let candidate = instant;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { date, minutes } = localParts(candidate, settings.timeZone);
    const quiet =
      from < until ? minutes >= from && minutes < until : minutes >= from || minutes < until;
    if (!quiet) {
      return candidate;
    }
    const endDate = from > until && minutes >= from ? followUpDueOn(date, 1) : date;
    const next = atLocalMinute(endDate, until, settings.timeZone);
    // A repeated local time may resolve to an occurrence that has already passed.
    candidate =
      next > candidate
        ? next
        : new Date(candidate.getTime() + ((until - minutes + 1440) % 1440) * minuteMs);
  }
  return candidate;
}
