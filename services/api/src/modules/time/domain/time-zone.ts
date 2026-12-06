// Pure timezone helpers built on Intl. Instants are UTC; local dates are YYYY-MM-DD civil dates.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatters.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      era: "short",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, value);
  }
  return value;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

function parts(epochMs: number, timeZone: string) {
  const values: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(epochMs))) {
    if (part.type === "era") {
      values.beforeCommonEra = Number(part.value === "BC");
    } else if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }
  if (values.beforeCommonEra) {
    values.year = 1 - values.year;
  }
  return values as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
}

function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/** Offset of the zone from UTC at an instant, in milliseconds. */
function offsetAt(epochMs: number, timeZone: string): number {
  const p = parts(epochMs, timeZone);
  const asUtc = utcDate(p.year, p.month, p.day).setUTCHours(p.hour, p.minute, p.second);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

/** Local civil date of an instant in a timezone. */
export function localDateOf(instant: string | number, timeZone: string): string {
  const p = parts(typeof instant === "number" ? instant : Date.parse(instant), timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * First instant of a local civil date. When midnight does not exist (a DST gap at
 * midnight), the first existing local instant of that date is returned.
 */
export function startOfLocalDate(localDate: string, timeZone: string): number {
  const [year, month, day] = localDate.split("-").map(Number);
  const guess = utcDate(year, month, day).getTime();
  const candidate = guess - offsetAt(guess - offsetAt(guess, timeZone), timeZone);
  const target = year * 10_000 + month * 100 + day;
  const halfHour = 30 * 60 * 1000;
  let lower = candidate - halfHour;
  let upper = candidate;
  const dateAt = (instant: number) => {
    const local = parts(instant, timeZone);
    return local.year * 10_000 + local.month * 100 + local.day;
  };
  // Find nearby instants around the start, including zones that skip midnight or a full date.
  for (let attempts = 0; attempts < 96 && dateAt(lower) >= target; attempts++) {
    lower -= halfHour;
  }
  for (let attempts = 0; attempts < 96 && dateAt(upper) < target; attempts++) {
    upper += halfHour;
  }
  while (upper - lower > 1) {
    const middle = Math.floor((lower + upper) / 2);
    if (dateAt(middle) < target) {
      lower = middle;
    } else {
      upper = middle;
    }
  }
  return upper;
}

export function addMonths(month: string, delta: number): string {
  const [year, value] = month.split("-").map(Number);
  const index = year * 12 + (value - 1) + delta;
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1)}`;
}

export function monthOf(instant: number, timeZone: string): string {
  return localDateOf(instant, timeZone).slice(0, 7);
}

/** UTC window [from, to) covering whole local months. */
export function monthWindow(
  firstMonth: string,
  lastMonth: string,
  timeZone: string
): { from: string; to: string } {
  return {
    from: new Date(startOfLocalDate(`${firstMonth}-01`, timeZone)).toISOString(),
    to: new Date(startOfLocalDate(`${addMonths(lastMonth, 1)}-01`, timeZone)).toISOString(),
  };
}

/** Default sync window: the previous and the current local month. */
export function defaultSyncWindow(now: number, timeZone: string) {
  const current = monthOf(now, timeZone);
  return monthWindow(addMonths(current, -1), current, timeZone);
}
