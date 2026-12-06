import type {
  TimeCorrection,
  TimeDay,
  TimeInterval,
  TimeRecord,
  TimeRecordFlag,
  TimeRecordView,
} from "@corely/contracts";
import { localDateOf, monthWindow } from "./time-zone";

/** Base record after the approved correction overlay; still undecorated by flags. */
export interface EffectiveRecord {
  id: string;
  staffId: string;
  origin: "provider" | "manual";
  record: TimeRecord | null;
  original: TimeInterval | null;
  effective: TimeInterval;
  description: string | null;
  voided: boolean;
  corrected: boolean;
  reviewRequired: boolean;
  pendingCorrectionId: string | null;
}

export const manualRecordId = (correctionId: string) => `manual:${correctionId}`;

const interval = (value: TimeInterval): TimeInterval => ({
  startAt: value.startAt,
  endAt: value.endAt,
  type: value.type,
});

export function decisionOrder(left: TimeCorrection, right: TimeCorrection) {
  return (
    (left.decisionSequence ?? 0) - (right.decisionSequence ?? 0) ||
    (left.decidedAt ?? "").localeCompare(right.decidedAt ?? "") ||
    left.id.localeCompare(right.id)
  );
}

/**
 * Effective record = latest source revision (or an approved added interval) with every
 * approved correction applied in decision order. Rejected and pending corrections change
 * nothing. A provider revision newer than the last applied correction leaves the correction
 * applied and marks the record for review.
 */
export function deriveEffectiveRecords(
  records: TimeRecord[],
  corrections: TimeCorrection[]
): EffectiveRecord[] {
  const result = new Map<string, EffectiveRecord>();
  for (const record of records) {
    const current = record.revisions[record.revisions.length - 1];
    result.set(record.id, {
      id: record.id,
      staffId: record.staffId,
      origin: "provider",
      record,
      original: interval(current),
      effective: interval(current),
      description: current.description,
      voided: false,
      corrected: false,
      reviewRequired: false,
      pendingCorrectionId: null,
    });
  }
  const approved = corrections
    .filter((correction) => correction.status === "approved")
    .sort(decisionOrder);
  for (const correction of approved) {
    if (correction.kind === "add" && correction.proposed) {
      const id = manualRecordId(correction.id);
      result.set(id, {
        id,
        staffId: correction.staffId,
        origin: "manual",
        record: null,
        original: null,
        effective: interval(correction.proposed),
        description: null,
        voided: false,
        corrected: true,
        reviewRequired: false,
        pendingCorrectionId: null,
      });
    }
  }
  const lastApplied = new Map<string, TimeCorrection>();
  for (const correction of approved) {
    const target = correction.recordId ? result.get(correction.recordId) : undefined;
    if (!target || target.staffId !== correction.staffId) {
      continue;
    }
    if (correction.kind === "adjust" && correction.proposed) {
      target.effective = interval(correction.proposed);
    } else if (correction.kind === "void") {
      target.voided = true;
    } else {
      continue;
    }
    target.corrected = true;
    lastApplied.set(target.id, correction);
  }
  for (const [id, correction] of lastApplied) {
    const target = result.get(id);
    const basedOn = target?.record?.revisions.find(
      (item) => item.revision === correction.basedOnRevision
    );
    const current = target?.record?.revisions.at(-1);
    if (
      target &&
      current &&
      correction.basedOnRevision !== null &&
      current.revision > correction.basedOnRevision &&
      (!basedOn ||
        Date.parse(basedOn.startAt) !== Date.parse(current.startAt) ||
        (basedOn.endAt === null ? null : Date.parse(basedOn.endAt)) !==
          (current.endAt === null ? null : Date.parse(current.endAt)) ||
        basedOn.type !== current.type)
    ) {
      target.reviewRequired = true;
    }
  }
  for (const correction of corrections) {
    const target = correction.recordId ? result.get(correction.recordId) : undefined;
    if (correction.status === "pending" && target) {
      target.pendingCorrectionId = correction.id;
    }
  }
  return [...result.values()];
}

/**
 * Consecutive REGULAR intervals of one staff member separated by less than this gap form one
 * work period (the German daily rest period is 11 hours). A break inside a work period is
 * inside work, independent of the calendar date, so night shifts are handled correctly.
 */
export const WORK_PERIOD_GAP_MS = 11 * 60 * 60 * 1000;

/** Records more than this far outside a month cannot change the month's flags or totals. */
export const EVALUATION_MARGIN_MS = 2 * 24 * 60 * 60 * 1000;

/** Bounded read and evaluation window for one local month. */
export function evaluationWindow(month: string, timeZone: string): { from: string; to: string } {
  const window = monthWindow(month, month, timeZone);
  return {
    from: new Date(Date.parse(window.from) - EVALUATION_MARGIN_MS).toISOString(),
    to: new Date(Date.parse(window.to) + EVALUATION_MARGIN_MS).toISOString(),
  };
}

/**
 * Ids of records that corrections may move into the window although their latest source start
 * lies outside it (for example an approved adjustment by several days).
 */
export function correctionTargetsIn(
  corrections: TimeCorrection[],
  window: { from: string; to: string }
): string[] {
  const from = Date.parse(window.from),
    to = Date.parse(window.to);
  const inside = (value: TimeInterval | null) =>
    Boolean(value && Date.parse(value.startAt) >= from && Date.parse(value.startAt) < to);
  return corrections
    .filter(
      (correction) =>
        correction.recordId &&
        correction.status !== "rejected" &&
        (inside(correction.proposed) || inside(correction.original))
    )
    .map((correction) => correction.recordId as string);
}

interface Span {
  id: string;
  start: number;
  end: number;
}

/** Sweep over start-sorted intervals: O(n log n) per staff member. */
function overlappingIds(spans: Span[]): Set<string> {
  const result = new Set<string>();
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  let reach: Span | null = null;
  for (const span of sorted) {
    if (reach && span.start < reach.end) {
      result.add(span.id);
      result.add(reach.id);
    }
    if (!reach || span.end > reach.end) {
      reach = span;
    }
  }
  return result;
}

/** Merge start-sorted REGULAR intervals into work periods. */
function workPeriods(spans: Span[]): Array<{ start: number; end: number }> {
  const periods: Array<{ start: number; end: number }> = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = periods[periods.length - 1];
    if (last && span.start - last.end < WORK_PERIOD_GAP_MS) {
      last.end = Math.max(last.end, span.end);
    } else {
      periods.push({ start: span.start, end: span.end });
    }
  }
  return periods;
}

/**
 * Decorate effective records with deterministic flags and counted durations.
 * - Duration is end − start in absolute seconds, so DST transitions never stretch it.
 * - The work date is the local date of start; an interval across midnight stays there.
 * - Running (no end) and invalid (end ≤ start) records count in no total.
 * - Two counted REGULAR intervals of the same staff member that overlap are both flagged;
 *   both still count.
 * - A counted BREAK not contained in a work period (see WORK_PERIOD_GAP_MS) is flagged
 *   breakOutsideWork.
 * - Voided and removed-at-source records stay visible but leave the totals.
 * Callers pass a bounded set (a month plus EVALUATION_MARGIN_MS on each side).
 */
export function evaluateRecords(records: EffectiveRecord[], timeZone: string): TimeRecordView[] {
  const facts = records.map((item) => {
    const start = Date.parse(item.effective.startAt);
    const end = item.effective.endAt === null ? null : Date.parse(item.effective.endAt);
    const removed = Boolean(item.record?.removedAtSource);
    const running = end === null;
    const invalid = end !== null && end <= start;
    const excluded = item.voided || removed;
    const workDate = localDateOf(start, timeZone);
    const valid = !running && !invalid;
    return { item, start, end, removed, running, invalid, excluded, workDate, valid };
  });
  const counted = (fact: (typeof facts)[number], type: TimeInterval["type"]) =>
    fact.valid && !fact.excluded && fact.item.effective.type === type;
  const regularByStaff = new Map<string, Span[]>();
  for (const fact of facts) {
    if (counted(fact, "REGULAR")) {
      const spans = regularByStaff.get(fact.item.staffId) ?? [];
      spans.push({ id: fact.item.id, start: fact.start, end: fact.end as number });
      regularByStaff.set(fact.item.staffId, spans);
    }
  }
  const overlapping = new Set<string>();
  const periods = new Map<string, Array<{ start: number; end: number }>>();
  for (const [staffId, spans] of regularByStaff) {
    overlappingIds(spans).forEach((id) => overlapping.add(id));
    periods.set(staffId, workPeriods(spans));
  }
  const insideWork = (staffId: string, start: number, end: number) =>
    (periods.get(staffId) ?? []).some((period) => start >= period.start && end <= period.end);
  return facts
    .map((fact): TimeRecordView => {
      const { item } = fact;
      const flags: TimeRecordFlag[] = [];
      const duration = fact.valid ? Math.round(((fact.end as number) - fact.start) / 1000) : null;
      if (fact.running) {
        flags.push("running");
      }
      if (fact.invalid) {
        flags.push("invalid");
      }
      if (overlapping.has(item.id)) {
        flags.push("overlapping");
      }
      if (counted(fact, "BREAK") && !insideWork(item.staffId, fact.start, fact.end as number)) {
        flags.push("breakOutsideWork");
      }
      if (fact.valid && localDateOf((fact.end as number) - 1, timeZone) !== fact.workDate) {
        flags.push("crossesMidnight");
      }
      if (fact.removed) {
        flags.push("removedAtSource");
      }
      if (item.reviewRequired) {
        flags.push("reviewRequired");
      }
      if (item.voided) {
        flags.push("voided");
      }
      const record = item.record;
      const current = record?.revisions[record.revisions.length - 1];
      return {
        id: item.id,
        staffId: item.staffId,
        workDate: fact.workDate,
        origin: item.origin,
        source:
          record && current
            ? {
                provider: record.provider,
                providerEntryId: record.providerEntryId,
                providerUserId: record.providerUserId,
                providerWorkspaceId: record.providerWorkspaceId,
                connectionId: record.connectionId,
                revision: current.revision,
                revisionCount: record.revisions.length,
                firstSeenAt: record.firstSeenAt,
                lastSeenAt: record.lastSeenAt,
                removedAtSource: record.removedAtSource,
              }
            : null,
        original: item.original,
        effective: item.effective,
        description: item.description,
        durationSeconds: duration,
        countedSeconds:
          counted(fact, "REGULAR") || counted(fact, "BREAK") ? (duration as number) : 0,
        flags,
        corrected: item.corrected,
        pendingCorrectionId: item.pendingCorrectionId,
        sourceHistory: (record?.revisions ?? []).map((revision) => ({
          startAt: revision.startAt,
          endAt: revision.endAt,
          type: revision.type,
          revision: revision.revision,
          seenAt: revision.seenAt,
        })),
      };
    })
    .sort(
      (a, b) => a.effective.startAt.localeCompare(b.effective.startAt) || a.id.localeCompare(b.id)
    );
}

/** Group evaluated records by work date with worked and break totals. */
export function summarizeDays(records: TimeRecordView[]): {
  days: TimeDay[];
  workedSeconds: number;
  breakSeconds: number;
} {
  const days = new Map<string, TimeDay>();
  for (const record of records) {
    const day = days.get(record.workDate) ?? {
      workDate: record.workDate,
      workedSeconds: 0,
      breakSeconds: 0,
      records: [],
    };
    day.records.push(record);
    if (record.effective.type === "REGULAR") {
      day.workedSeconds += record.countedSeconds;
    } else if (record.effective.type === "BREAK") {
      day.breakSeconds += record.countedSeconds;
    }
    days.set(record.workDate, day);
  }
  const sorted = [...days.values()].sort((a, b) => a.workDate.localeCompare(b.workDate));
  return {
    days: sorted,
    workedSeconds: sorted.reduce((sum, day) => sum + day.workedSeconds, 0),
    breakSeconds: sorted.reduce((sum, day) => sum + day.breakSeconds, 0),
  };
}
