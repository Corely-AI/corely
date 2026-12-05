import type {
  TimeCorrection,
  TimeDay,
  TimeInterval,
  TimeRecord,
  TimeRecordFlag,
  TimeRecordView,
} from "@corely/contracts";
import { localDateOf } from "./time-zone";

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

const decisionOrder = (left: TimeCorrection, right: TimeCorrection) =>
  (left.decidedAt ?? "").localeCompare(right.decidedAt ?? "") || left.id.localeCompare(right.id);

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
    const revision = target?.record?.revisions[target.record.revisions.length - 1].revision;
    if (target && revision && (correction.basedOnRevision ?? revision) < revision) {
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

const overlaps = (a: TimeInterval, b: TimeInterval) =>
  Date.parse(a.startAt) < Date.parse(b.endAt ?? a.startAt) &&
  Date.parse(b.startAt) < Date.parse(a.endAt ?? b.startAt);

/**
 * Decorate effective records with deterministic flags and counted durations.
 * - Duration is end − start in absolute seconds, so DST transitions never stretch it.
 * - The work date is the local date of start; an interval across midnight stays there.
 * - Running (no end) and invalid (end ≤ start) records count in no total.
 * - Two counted REGULAR intervals that overlap are both flagged; both still count.
 * - A counted BREAK outside the day's working envelope (first REGULAR start to last
 *   REGULAR end of the same work date) is flagged breakOutsideWork.
 * - Voided and removed-at-source records stay visible but leave the totals.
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
  const regular = facts.filter((fact) => counted(fact, "REGULAR"));
  const overlapping = new Set<string>();
  for (let i = 0; i < regular.length; i += 1) {
    for (let j = i + 1; j < regular.length; j += 1) {
      const a = regular[i],
        b = regular[j];
      if (a.item.staffId === b.item.staffId && overlaps(a.item.effective, b.item.effective)) {
        overlapping.add(a.item.id);
        overlapping.add(b.item.id);
      }
    }
  }
  const envelopes = new Map<string, { start: number; end: number }>();
  for (const fact of regular) {
    const key = `${fact.item.staffId}|${fact.workDate}`;
    const envelope = envelopes.get(key);
    envelopes.set(key, {
      start: Math.min(envelope?.start ?? fact.start, fact.start),
      end: Math.max(envelope?.end ?? (fact.end as number), fact.end as number),
    });
  }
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
      if (counted(fact, "BREAK")) {
        const envelope = envelopes.get(`${item.staffId}|${fact.workDate}`);
        if (!envelope || fact.start < envelope.start || (fact.end as number) > envelope.end) {
          flags.push("breakOutsideWork");
        }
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
