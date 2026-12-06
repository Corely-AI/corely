import type { PlannedShift } from "@corely/contracts";

/** Real-time window (UTC ISO instants), the same shape People availability windows use. */
export interface ScheduleWindow {
  startAt: string;
  endAt: string;
}

/** Sorted union of the windows; overlapping and touching windows are joined. */
export function mergeWindows(windows: readonly ScheduleWindow[]): ScheduleWindow[] {
  const sorted = windows
    .map((window) => ({ start: Date.parse(window.startAt), end: Date.parse(window.endAt) }))
    .filter((window) => window.start < window.end)
    .sort((first, second) => first.start - second.start || first.end - second.end);
  const merged: { start: number; end: number }[] = [];
  for (const window of sorted) {
    const last = merged.at(-1);
    if (last && window.start <= last.end) {
      last.end = Math.max(last.end, window.end);
    } else {
      merged.push({ ...window });
    }
  }
  return merged.map((window) => ({
    startAt: new Date(window.start).toISOString(),
    endAt: new Date(window.end).toISOString(),
  }));
}

/** One staff member's published shifts as merged windows clipped to `[from, to)`. */
export function staffShiftWindows(
  shifts: readonly PlannedShift[],
  staffId: string,
  from: Date,
  to: Date
): ScheduleWindow[] {
  const lower = from.getTime();
  const upper = to.getTime();
  return mergeWindows(
    shifts
      .filter((shift) => shift.staffId === staffId)
      .map((shift) => ({
        start: Math.max(Date.parse(shift.startsAt), lower),
        end: Math.min(Date.parse(shift.endsAt), upper),
      }))
      .filter((window) => window.start < window.end)
      .map((window) => ({
        startAt: new Date(window.start).toISOString(),
        endAt: new Date(window.end).toISOString(),
      }))
  );
}

/** True when one merged window contains the whole interval. */
export function coversInterval(windows: readonly ScheduleWindow[], from: Date, to: Date): boolean {
  return mergeWindows(windows).some(
    (window) =>
      Date.parse(window.startAt) <= from.getTime() && Date.parse(window.endAt) >= to.getTime()
  );
}
