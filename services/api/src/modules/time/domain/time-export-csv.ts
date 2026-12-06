import type { TimeExportBatch, TimeExportLine } from "@corely/contracts";

/**
 * CSV schema v1 (RFC 4180, UTF-8, CRLF, comma separated, header row first). Seconds are the
 * authoritative unit; minutes and decimal hours are derived per row from that row's seconds and
 * rounded half away from zero, so only the seconds columns reconcile exactly across rows.
 * Row types: `period` and `adjustment` lines, one `staff_total` row after each staff member's
 * lines and one final `batch_total` row. No wage, overtime or payroll values are included.
 */
export const TIME_EXPORT_CSV_COLUMNS = [
  "schema_version",
  "line_type",
  "batch_id",
  "created_at",
  "line_id",
  "adjusts_batch_id",
  "adjusts_line_id",
  "staff_id",
  "staff_name",
  "month",
  "time_zone",
  "work_date",
  "worked_seconds",
  "worked_minutes",
  "worked_hours_decimal",
  "break_seconds",
  "break_minutes",
  "break_hours_decimal",
  "source_record_ids",
  "approval_version",
  "snapshot_hash",
] as const;

type Row = Record<(typeof TIME_EXPORT_CSV_COLUMNS)[number], string>;

/** Integer division rounded half away from zero. */
function roundDiv(value: number, divisor: number): number {
  const magnitude = Math.floor((Math.abs(value) * 2 + divisor) / (divisor * 2));
  return value < 0 ? -magnitude : magnitude;
}

export const minutesOf = (seconds: number) => String(roundDiv(seconds, 60));

/** Decimal hours with two places, e.g. 27000 → "7.50", -900 → "-0.25". */
export function hoursOf(seconds: number): string {
  const hundredths = roundDiv(seconds, 36);
  const sign = hundredths < 0 ? "-" : "";
  const absolute = Math.abs(hundredths);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

/** Quote when needed and neutralise spreadsheet formulas in free text. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Signed numeric cells are written as-is; only free text goes through formula escaping. */
const numericColumns = new Set<string>([
  "worked_seconds",
  "worked_minutes",
  "worked_hours_decimal",
  "break_seconds",
  "break_minutes",
  "break_hours_decimal",
]);

function amounts(workedSeconds: number, breakSeconds: number) {
  return {
    worked_seconds: String(workedSeconds),
    worked_minutes: minutesOf(workedSeconds),
    worked_hours_decimal: hoursOf(workedSeconds),
    break_seconds: String(breakSeconds),
    break_minutes: minutesOf(breakSeconds),
    break_hours_decimal: hoursOf(breakSeconds),
  };
}

/** Render a stored batch. The same batch always yields byte-identical output. */
export function renderExportCsv(batch: TimeExportBatch): string {
  const base = {
    schema_version: String(batch.schemaVersion),
    batch_id: batch.id,
    created_at: batch.createdAt,
  };
  const rows: Row[] = [];
  const lineRow = (line: TimeExportLine): Row => ({
    ...base,
    line_type: line.lineType,
    line_id: line.lineId,
    adjusts_batch_id: line.adjustsBatchId ?? "",
    adjusts_line_id: line.adjustsLineId ?? "",
    staff_id: line.staffId,
    staff_name: line.staffName,
    month: line.month,
    time_zone: line.timeZone,
    work_date: line.workDate,
    ...amounts(line.workedSeconds, line.breakSeconds),
    source_record_ids: line.sourceRecordIds.join("|"),
    approval_version: String(line.approvalVersion),
    snapshot_hash: line.snapshotHash,
  });
  const linesBySnapshot = new Map<string, TimeExportLine[]>();
  for (const line of batch.lines) {
    const lines = linesBySnapshot.get(line.snapshotId) ?? [];
    lines.push(line);
    linesBySnapshot.set(line.snapshotId, lines);
  }
  for (const period of batch.periods) {
    for (const line of linesBySnapshot.get(period.snapshotId) ?? []) {
      rows.push(lineRow(line));
    }
    rows.push({
      ...base,
      line_type: "staff_total",
      line_id: "",
      adjusts_batch_id: period.previousBatchId ?? "",
      adjusts_line_id: "",
      staff_id: period.staffId,
      staff_name: period.staffName,
      month: batch.month,
      time_zone: batch.timeZone,
      work_date: "",
      ...amounts(period.workedSeconds, period.breakSeconds),
      source_record_ids: "",
      approval_version: String(period.approvalVersion),
      snapshot_hash: period.snapshotHash,
    });
  }
  rows.push({
    ...base,
    line_type: "batch_total",
    line_id: "",
    adjusts_batch_id: "",
    adjusts_line_id: "",
    staff_id: "",
    staff_name: "",
    month: batch.month,
    time_zone: batch.timeZone,
    work_date: "",
    ...amounts(batch.totals.workedSeconds, batch.totals.breakSeconds),
    source_record_ids: "",
    approval_version: "",
    snapshot_hash: "",
  });
  const lines = [
    TIME_EXPORT_CSV_COLUMNS.join(","),
    ...rows.map((row) =>
      TIME_EXPORT_CSV_COLUMNS.map((column) =>
        numericColumns.has(column) ? row[column] : cell(row[column])
      ).join(",")
    ),
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export const exportFileName = (batch: TimeExportBatch) =>
  `corely-time-${batch.month}-${batch.id}.csv`;
