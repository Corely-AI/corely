import type {
  TimeExportBatch,
  TimeExportLine,
  TimeExportPeriod,
  TimePeriod,
  TimePeriodSnapshot,
} from "@corely/contracts";
import { snapshotId } from "./time-period";

/** What earlier batches of a month exported for one staff member. */
export interface PreviousExport {
  snapshotId: string;
  batchId: string;
  /** Latest exported line per work date (period line or a later adjustment). */
  lastLines: Map<string, { batchId: string; lineId: string }>;
  offset?: true;
}

export interface ExportItem {
  snapshot: TimePeriodSnapshot;
  staffName: string;
  previous: { export: PreviousExport; snapshot: TimePeriodSnapshot } | null;
}

const chronological = (batches: TimeExportBatch[]) =>
  [...batches].sort((a, b) => a.sequence - b.sequence);

export const exportedSnapshotIds = (batches: TimeExportBatch[]) =>
  new Set(
    batches
      .filter((batch) => !batch.offset)
      .flatMap((batch) => batch.periods.map((period) => period.snapshotId))
  );

/** Batch that exported a snapshot, if any. */
export const batchOfSnapshot = (batches: TimeExportBatch[], id: string) =>
  batches.find(
    (batch) => !batch.offset && batch.periods.some((period) => period.snapshotId === id)
  ) ?? null;

/** Latest balance header, whose offset flag matters even with no new approval mapping. */
export function latestExport(headers: Omit<TimeExportBatch, "lines">[], staffId: string) {
  const batch = [...headers]
    .sort((a, b) => b.sequence - a.sequence)
    .find((entry) => entry.periods.some((period) => period.staffId === staffId));
  const period = batch?.periods.find((entry) => entry.staffId === staffId);
  return batch && period
    ? {
        snapshotId: period.snapshotId,
        batchId: batch.id,
        offset: batch.offset,
        timeZone: batch.timeZone,
      }
    : null;
}

/** The most recent export of a staff member's month across earlier batches. */
export function previousExport(batches: TimeExportBatch[], staffId: string): PreviousExport | null {
  let result: PreviousExport | null = null;
  for (const batch of chronological(batches)) {
    const period = batch.periods.find((item) => item.staffId === staffId);
    if (!period) {
      continue;
    }
    const lastLines = new Map(result?.lastLines ?? []);
    for (const line of batch.lines) {
      if (line.staffId === staffId) {
        lastLines.set(line.workDate, { batchId: batch.id, lineId: line.lineId });
      }
    }
    result = {
      snapshotId: period.snapshotId,
      batchId: batch.id,
      lastLines,
      ...(batch.offset ? { offset: true as const } : {}),
    };
  }
  return result;
}

/** Approved periods whose latest approval snapshot has not been exported yet. */
export function readySnapshotIds(periods: TimePeriod[], batches: TimeExportBatch[]): string[] {
  const exported = exportedSnapshotIds(batches);
  return periods
    .filter((period) => period.status === "approved" && period.latestApprovalVersion > 0)
    .map((period) => snapshotId(period.staffId, period.month, period.latestApprovalVersion))
    .filter((id) => !exported.has(id));
}

export function countedRecordIds(snapshot: TimePeriodSnapshot): Set<string> {
  return new Set(
    snapshot.content.records
      .filter((record) => record.countedSeconds > 0)
      .map((record) => record.recordId)
  );
}

/** Equal day totals can still require a new export baseline after cross-zone reassignment. */
export function hasAttributionChange(
  snapshot: TimePeriodSnapshot,
  previous: TimePeriodSnapshot | null
): boolean {
  if (!previous || previous.content.timeZone === snapshot.content.timeZone) {
    return false;
  }
  const current = countedRecordIds(snapshot);
  const before = countedRecordIds(previous);
  return before.size !== current.size || [...before].some((id) => !current.has(id));
}

/** Effective balance after an explicit reversal of an exported month. */
export function withoutExportedTime(snapshot: TimePeriodSnapshot): TimePeriodSnapshot {
  return {
    ...snapshot,
    content: { ...snapshot.content, records: [], days: [], workedSeconds: 0, breakSeconds: 0 },
  };
}

type DayTotals = { workedSeconds: number; breakSeconds: number; recordIds: string[] };

/** Per-day counted totals of a snapshot; records that count nothing are not referenced. */
function dayTotals(snapshot: TimePeriodSnapshot): Map<string, DayTotals> {
  const counted = countedRecordIds(snapshot);
  return new Map(
    snapshot.content.days.map((day) => [
      day.workDate,
      {
        workedSeconds: day.workedSeconds,
        breakSeconds: day.breakSeconds,
        recordIds: day.recordIds.filter((id) => counted.has(id)),
      },
    ])
  );
}

/**
 * A first export needs counted time. Later exports need a daily change from the previous batch.
 */
export function hasExportDelta(
  snapshot: TimePeriodSnapshot,
  previous: TimePeriodSnapshot | null
): boolean {
  if (!previous) {
    return snapshot.content.days.some((day) => day.workedSeconds !== 0 || day.breakSeconds !== 0);
  }
  const current = dayTotals(snapshot);
  const before = dayTotals(previous);
  return [...new Set([...current.keys(), ...before.keys()])].some(
    (date) =>
      (current.get(date)?.workedSeconds ?? 0) !== (before.get(date)?.workedSeconds ?? 0) ||
      (current.get(date)?.breakSeconds ?? 0) !== (before.get(date)?.breakSeconds ?? 0)
  );
}

/**
 * Build an immutable batch. A first export emits one `period` line per day with counted time.
 * A re-approved period that was exported before emits `adjustment` lines: per day the delta
 * against the last exported snapshot, referencing the earlier batch and line. Days without a
 * change produce no line; earlier lines are never replaced.
 */
export function buildExportBatch(input: {
  id: string;
  workspaceId: string;
  month: string;
  sequence: number;
  timeZone: string;
  createdBy: string;
  createdAt: string;
  items: ExportItem[];
}): TimeExportBatch {
  const items = [...input.items].sort(
    (a, b) =>
      a.staffName.localeCompare(b.staffName, "en") ||
      a.snapshot.staffId.localeCompare(b.snapshot.staffId)
  );
  const lines: TimeExportLine[] = [];
  const periods: TimeExportPeriod[] = [];
  for (const item of items) {
    const { snapshot } = item;
    const current = dayTotals(snapshot);
    const previous = item.previous ? dayTotals(item.previous.snapshot) : null;
    const dates = [...new Set([...current.keys(), ...(previous?.keys() ?? [])])].sort();
    const own: TimeExportLine[] = [];
    for (const workDate of dates) {
      const now = current.get(workDate);
      const before = previous?.get(workDate);
      const workedSeconds = (now?.workedSeconds ?? 0) - (before?.workedSeconds ?? 0);
      const breakSeconds = (now?.breakSeconds ?? 0) - (before?.breakSeconds ?? 0);
      if (workedSeconds === 0 && breakSeconds === 0) {
        continue;
      }
      const lineNo = lines.length + own.length + 1;
      const adjusted = item.previous?.export.lastLines.get(workDate);
      own.push({
        lineId: `${input.id}-${String(lineNo).padStart(4, "0")}`,
        lineNo,
        lineType: item.previous ? "adjustment" : "period",
        staffId: snapshot.staffId,
        staffName: item.staffName,
        month: snapshot.month,
        timeZone: snapshot.content.timeZone,
        workDate,
        workedSeconds,
        breakSeconds,
        sourceRecordIds: now?.recordIds ?? [],
        snapshotId: snapshot.id,
        snapshotHash: snapshot.snapshotHash,
        approvalVersion: snapshot.approvalVersion,
        adjustsBatchId: item.previous ? (adjusted?.batchId ?? item.previous.export.batchId) : null,
        adjustsLineId: item.previous ? (adjusted?.lineId ?? null) : null,
      });
    }
    lines.push(...own);
    periods.push({
      staffId: snapshot.staffId,
      staffName: item.staffName,
      snapshotId: snapshot.id,
      snapshotHash: snapshot.snapshotHash,
      approvalVersion: snapshot.approvalVersion,
      kind: item.previous ? "adjustment" : "period",
      previousSnapshotId: item.previous?.export.snapshotId ?? null,
      previousBatchId: item.previous?.export.batchId ?? null,
      lineCount: own.length,
      workedSeconds: own.reduce((sum, line) => sum + line.workedSeconds, 0),
      breakSeconds: own.reduce((sum, line) => sum + line.breakSeconds, 0),
    });
  }
  return {
    id: input.id,
    workspaceId: input.workspaceId,
    month: input.month,
    sequence: input.sequence,
    schemaVersion: 1,
    timeZone: input.timeZone,
    createdBy: input.createdBy,
    createdAt: input.createdAt,
    periods,
    lines,
    totals: {
      staffCount: periods.length,
      lineCount: lines.length,
      periodLines: lines.filter((line) => line.lineType === "period").length,
      adjustmentLines: lines.filter((line) => line.lineType === "adjustment").length,
      workedSeconds: lines.reduce((sum, line) => sum + line.workedSeconds, 0),
      breakSeconds: lines.reduce((sum, line) => sum + line.breakSeconds, 0),
    },
  };
}
