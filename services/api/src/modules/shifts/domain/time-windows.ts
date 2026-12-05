/** Half-open real-time window `[startAt, endAt)` as ISO instants. */
export interface TimeWindow {
  startAt: string;
  endAt: string;
}

type Span = { start: number; end: number };

const toSpan = (window: TimeWindow): Span => ({
  start: Date.parse(window.startAt),
  end: Date.parse(window.endAt),
});
const toWindow = (span: Span): TimeWindow => ({
  startAt: new Date(span.start).toISOString(),
  endAt: new Date(span.end).toISOString(),
});

function mergeSpans(spans: Span[]): Span[] {
  const sorted = spans
    .filter((span) => span.start < span.end)
    .sort((first, second) => first.start - second.start);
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

/** Sorted union; touching windows are joined. */
export function mergeWindows(windows: readonly TimeWindow[]): TimeWindow[] {
  return mergeSpans(windows.map(toSpan)).map(toWindow);
}

/** Parts of `interval` not covered by any of `cover`. */
export function uncoveredParts(interval: TimeWindow, cover: readonly TimeWindow[]): TimeWindow[] {
  const target = toSpan(interval);
  const gaps: Span[] = [];
  let cursor = target.start;
  for (const span of mergeSpans(cover.map(toSpan))) {
    if (span.end <= cursor) {
      continue;
    }
    if (span.start >= target.end) {
      break;
    }
    if (span.start > cursor) {
      gaps.push({ start: cursor, end: span.start });
    }
    cursor = Math.max(cursor, span.end);
    if (cursor >= target.end) {
      break;
    }
  }
  if (cursor < target.end) {
    gaps.push({ start: cursor, end: target.end });
  }
  return gaps.map(toWindow);
}

/** Overlapping part of two windows, or null when they do not overlap. */
export function windowOverlap(first: TimeWindow, second: TimeWindow): TimeWindow | null {
  const a = toSpan(first);
  const b = toSpan(second);
  const start = Math.max(a.start, b.start);
  const end = Math.min(a.end, b.end);
  return start < end ? toWindow({ start, end }) : null;
}

/** Intersection of two window sets. */
export function intersectWindows(
  first: readonly TimeWindow[],
  second: readonly TimeWindow[]
): TimeWindow[] {
  const result: TimeWindow[] = [];
  for (const a of mergeWindows(first)) {
    for (const b of mergeWindows(second)) {
      const overlap = windowOverlap(a, b);
      if (overlap) {
        result.push(overlap);
      }
    }
  }
  return mergeWindows(result);
}

/** True when `outer` fully contains `inner`. */
export function windowContains(outer: TimeWindow, inner: TimeWindow): boolean {
  return (
    Date.parse(outer.startAt) <= Date.parse(inner.startAt) &&
    Date.parse(outer.endAt) >= Date.parse(inner.endAt)
  );
}
