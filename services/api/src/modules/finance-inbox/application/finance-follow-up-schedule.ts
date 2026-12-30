import type { FinanceFollowUpSettings } from "@corely/contracts";

function localParts(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant).match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}):(\d{2})$/);
  if (!parts) {
    throw new Error("Cannot determine workspace local time");
  }
  return { date: parts[1], minutes: Number(parts[2]) * 60 + Number(parts[3]) };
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

export function dayStartForFollowUp(date: string, timeZone: string) {
  // Start at 09:00 workspace time, which avoids ambiguous overnight clock changes.
  const target = Date.parse(`${date}T09:00:00.000Z`);
  let instant = new Date(target);
  for (let attempt = 0; attempt < 3; attempt++) {
    const local = localParts(instant, timeZone);
    const localAsUtc = Date.parse(`${local.date}T00:00:00.000Z`) + local.minutes * minuteMs;
    if (localAsUtc === target) {
      return instant;
    }
    instant = new Date(instant.getTime() + target - localAsUtc);
  }
  return instant;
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
    const local = localParts(candidate, settings.timeZone).minutes;
    const quiet = from < until ? local >= from && local < until : local >= from || local < until;
    if (!quiet) {
      return candidate;
    }
    const wait = (until - local + 1440) % 1440;
    candidate = new Date(candidate.getTime() + wait * minuteMs);
  }
  return candidate;
}
