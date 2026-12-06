export interface StaffWindow {
  startAt: string;
  endAt: string;
}

type Span = { start: number; end: number };

function spans(windows: readonly StaffWindow[]): Span[] {
  const sorted = windows
    .map((window) => ({ start: Date.parse(window.startAt), end: Date.parse(window.endAt) }))
    .filter((span) => span.start < span.end)
    .sort((first, second) => first.start - second.start || first.end - second.end);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

const toWindow = (span: Span): StaffWindow => ({
  startAt: new Date(span.start).toISOString(),
  endAt: new Date(span.end).toISOString(),
});

/** Sorted, merged intersection of two window sets (People availability ∩ published shifts). */
export function intersectStaffWindows(
  first: readonly StaffWindow[],
  second: readonly StaffWindow[]
): StaffWindow[] {
  const left = spans(first);
  const right = spans(second);
  const result: Span[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const start = Math.max(left[i].start, right[j].start);
    const end = Math.min(left[i].end, right[j].end);
    if (start < end) {
      result.push({ start, end });
    }
    if (left[i].end < right[j].end) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return result.map(toWindow);
}

/** True when one merged window contains the whole interval. */
export function staffWindowsCover(windows: readonly StaffWindow[], from: Date, to: Date): boolean {
  return spans(windows).some((span) => span.start <= from.getTime() && span.end >= to.getTime());
}
