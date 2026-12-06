import { SHIFTS_LIMITS } from "@corely/contracts";
import { ShiftsRuleViolation } from "./shifts-rule-violation";

const minuteMs = 60_000;
const dayMs = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  let value = formatters.get(timezone);
  if (!value) {
    value = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timezone, value);
  }
  return value;
}

/** Civil wall-clock parts of a real instant in `timezone`. */
export function civilParts(instant: number, timezone: string) {
  const parts = Object.fromEntries(
    formatter(timezone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    second: Number(parts.second),
  };
}

function offsetMs(instant: number, timezone: string) {
  const { date, time, second } = civilParts(instant, timezone);
  return Date.parse(`${date}T${time}:00Z`) + second * 1000 - instant;
}

/**
 * Real instant for a civil date and time in `timezone`.
 * Returns `null` for a nonexistent local time (DST gap). For an ambiguous time (DST fold) the
 * first occurrence (the earlier instant) is chosen.
 */
export function zonedInstant(date: string, time: string, timezone: string): number | null {
  const naive = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(naive)) {
    return null;
  }
  // Offsets around a civil time are those in effect within one day either side of it.
  const offsets = new Set(
    [naive - dayMs, naive - dayMs / 2, naive, naive + dayMs / 2, naive + dayMs].map((probe) =>
      offsetMs(probe, timezone)
    )
  );
  const matches = [...offsets]
    .map((offset) => naive - offset)
    .filter((instant) => {
      const local = civilParts(instant, timezone);
      return local.date === date && local.time === time;
    })
    .sort((first, second) => first - second);
  return matches[0] ?? null;
}

export function addCivilDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, independent of any timezone. */
export function civilWeekday(date: string): number {
  return new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay();
}

/** Inclusive number of civil days from `startDate` to `endDate`. */
export function civilDayCount(startDate: string, endDate: string): number {
  return (
    Math.round(
      (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / dayMs
    ) + 1
  );
}

export function eachCivilDate(startDate: string, endDate: string): string[] {
  const count = civilDayCount(startDate, endDate);
  return Array.from({ length: Math.max(0, count) }, (_, index) => addCivilDays(startDate, index));
}

export interface CivilShiftInterval {
  date: string;
  startTime: string;
  endTime: string;
}
export interface DerivedShiftInterval {
  startsAt: string;
  endsAt: string;
  /** True when the civil end falls on the day after `date`. */
  overnight: boolean;
  durationMinutes: number;
}

/**
 * Derives the real interval of a civil shift. `endTime <= startTime` ends on the next civil day.
 * Equal times, nonexistent local times and intervals longer than the limit are rejected.
 */
export function deriveShiftInterval(
  interval: CivilShiftInterval,
  timezone: string
): DerivedShiftInterval {
  if (interval.startTime === interval.endTime) {
    throw new ShiftsRuleViolation("INVALID_INTERVAL", "Start and end times must differ");
  }
  const overnight = interval.endTime < interval.startTime;
  const start = zonedInstant(interval.date, interval.startTime, timezone);
  if (start === null) {
    throw new ShiftsRuleViolation(
      "NONEXISTENT_LOCAL_TIME",
      `${interval.date} ${interval.startTime} does not exist in ${timezone}`
    );
  }
  const endDate = overnight ? addCivilDays(interval.date, 1) : interval.date;
  const end = zonedInstant(endDate, interval.endTime, timezone);
  if (end === null) {
    throw new ShiftsRuleViolation(
      "NONEXISTENT_LOCAL_TIME",
      `${endDate} ${interval.endTime} does not exist in ${timezone}`
    );
  }
  const durationMinutes = Math.round((end - start) / minuteMs);
  if (durationMinutes <= 0) {
    throw new ShiftsRuleViolation("INVALID_INTERVAL", "The shift must end after it starts");
  }
  if (durationMinutes > SHIFTS_LIMITS.shiftMinutesMax) {
    throw new ShiftsRuleViolation("INTERVAL_TOO_LONG", "A shift cannot last longer than 24 hours");
  }
  return {
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
    overnight,
    durationMinutes,
  };
}

/** Half-open real-time overlap check for derived intervals (reused by coverage rules). */
export function intervalsOverlap(
  first: { startsAt: string; endsAt: string },
  second: { startsAt: string; endsAt: string }
): boolean {
  return (
    Date.parse(first.startsAt) < Date.parse(second.endsAt) &&
    Date.parse(second.startsAt) < Date.parse(first.endsAt)
  );
}
