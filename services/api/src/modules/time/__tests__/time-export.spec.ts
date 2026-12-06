import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TimePeriod } from "@corely/contracts";
import { exportScenario } from "./time-export-fixture";
import { hoursOf, minutesOf, renderExportCsv } from "../domain/time-export-csv";
import {
  batchOfSnapshot,
  exportedSnapshotIds,
  hasExportDelta,
  previousExport,
  readySnapshotIds,
} from "../domain/time-export";

const golden = (name: string) =>
  readFileSync(path.join(__dirname, "fixtures", "export", name), "utf8");

describe("export batches", () => {
  const { first, second, third, snapshots } = exportScenario();

  it("emits one period line per day with counted time and source record ids", () => {
    expect(first.totals).toEqual({
      staffCount: 2,
      lineCount: 4,
      periodLines: 4,
      adjustmentLines: 0,
      workedSeconds: (8.5 + 3 + 4 + 8) * 3600,
      breakSeconds: 1800 + 2700,
    });
    const ada = first.lines.filter((line) => line.staffId === "staff-ada");
    expect(ada.map((line) => [line.workDate, line.workedSeconds, line.breakSeconds])).toEqual([
      ["2026-03-02", 8.5 * 3600, 1800],
      // DST day: three absolute hours although the wall clock shows 01:00–05:00.
      ["2026-03-29", 3 * 3600, 0],
      ["2026-03-31", 4 * 3600, 0],
    ]);
    expect(ada[0]).toMatchObject({
      lineType: "period",
      sourceRecordIds: ["clockify:ada-1", "clockify:ada-2"],
      snapshotId: "staff-ada:2026-03:v1",
      approvalVersion: 1,
      adjustsBatchId: null,
      adjustsLineId: null,
      timeZone: "Europe/Berlin",
    });
    expect(new Set(first.lines.map((line) => line.lineId)).size).toBe(first.lines.length);
  });

  it("emits per-day adjustment deltas referencing the earlier batch and line", () => {
    const original = first.lines.find(
      (line) => line.staffId === "staff-ada" && line.workDate === "2026-03-02"
    )!;
    expect(second.periods).toEqual([
      expect.objectContaining({
        kind: "adjustment",
        snapshotId: "staff-ada:2026-03:v2",
        previousSnapshotId: "staff-ada:2026-03:v1",
        previousBatchId: first.id,
        lineCount: 2,
        workedSeconds: 1800 + 4.25 * 3600,
      }),
    ]);
    expect(second.lines.map((line) => [line.lineType, line.workDate, line.workedSeconds])).toEqual([
      ["adjustment", "2026-03-02", 1800],
      ["adjustment", "2026-03-30", 4.25 * 3600],
    ]);
    expect(second.lines[0]).toMatchObject({
      adjustsBatchId: first.id,
      adjustsLineId: original.lineId,
      sourceRecordIds: ["clockify:ada-1", "clockify:ada-2"],
    });
    // A day without an earlier line references the earlier batch only.
    expect(second.lines[1]).toMatchObject({
      adjustsBatchId: first.id,
      adjustsLineId: null,
      sourceRecordIds: ["manual:corr-add"],
    });
    // Reversal of the 30 March addition references the adjustment line of batch two.
    expect(third.lines).toEqual([
      expect.objectContaining({
        lineType: "adjustment",
        workDate: "2026-03-30",
        workedSeconds: -4.25 * 3600,
        sourceRecordIds: [],
        adjustsBatchId: second.id,
        adjustsLineId: second.lines[1].lineId,
      }),
    ]);
    // Period + adjustments reconcile to the latest approved snapshot per day.
    const net = [first, second, third]
      .flatMap((batch) => batch.lines)
      .filter((line) => line.staffId === "staff-ada")
      .reduce((sum, line) => sum + line.workedSeconds, 0);
    expect(net).toBe(snapshots.ada3.snapshot.content.workedSeconds);
  });

  it("tracks exported snapshots and readiness without double counting", () => {
    const batches = [first, second];
    const approved = (staffId: string, latestApprovalVersion: number): TimePeriod => ({
      id: `${staffId}:2026-03`,
      workspaceId: "ws",
      staffId,
      month: "2026-03",
      status: "approved",
      version: 1,
      latestApprovalVersion,
      history: [],
    });
    expect([...exportedSnapshotIds(batches)].sort()).toEqual([
      "staff-ada:2026-03:v1",
      "staff-ada:2026-03:v2",
      "staff-ben:2026-03:v1",
    ]);
    expect(readySnapshotIds([approved("staff-ada", 2), approved("staff-ben", 1)], batches)).toEqual(
      []
    );
    expect(readySnapshotIds([approved("staff-ada", 3)], batches)).toEqual(["staff-ada:2026-03:v3"]);
    expect(
      readySnapshotIds([{ ...approved("staff-ada", 3), status: "changedAfterApproval" }], batches)
    ).toEqual([]);
    expect(batchOfSnapshot(batches, "staff-ada:2026-03:v2")?.id).toBe(second.id);
    expect(previousExport(batches, "staff-ben")).toMatchObject({ batchId: first.id });
    expect(previousExport(batches, "staff-ada")?.lastLines.get("2026-03-30")).toEqual({
      batchId: second.id,
      lineId: second.lines[1].lineId,
    });
  });
});

describe("export deltas", () => {
  it("exports a re-approval only when a day's totals changed", () => {
    const { snapshots } = exportScenario();
    const [ada1, ada2] = [snapshots.ada1.snapshot, snapshots.ada2.snapshot];
    expect(hasExportDelta(ada1, null)).toBe(true);
    expect(hasExportDelta(ada2, ada1)).toBe(true);
    // Same per-day totals with other records (e.g. an interval moved within the day): no delta.
    const moved = structuredClone(ada1);
    moved.id = "staff-ada:2026-03:v9";
    moved.content.days = moved.content.days.map((day) => ({ ...day, recordIds: ["other"] }));
    expect(hasExportDelta(moved, ada1)).toBe(false);
  });
});

describe("CSV schema v1", () => {
  const { first, second, third } = exportScenario();

  it("rounds derived units half away from zero", () => {
    expect([minutesOf(29), minutesOf(30), minutesOf(-30), minutesOf(27000)]).toEqual([
      "0",
      "1",
      "-1",
      "450",
    ]);
    expect([hoursOf(27000), hoursOf(-900), hoursOf(18), hoursOf(17), hoursOf(0)]).toEqual([
      "7.50",
      "-0.25",
      "0.01",
      "0.00",
      "0.00",
    ]);
  });

  it("renders batches byte-for-byte like the golden files (DST month, adjustments)", () => {
    expect(renderExportCsv(first)).toBe(golden("time-export-2026-03-batch-1.csv"));
    expect(renderExportCsv(second)).toBe(golden("time-export-2026-03-batch-2.csv"));
    expect(renderExportCsv(third)).toBe(golden("time-export-2026-03-batch-3.csv"));
    expect(renderExportCsv(first)).toBe(renderExportCsv(structuredClone(first)));
  });

  it("neutralises formulas in free text and keeps one header row", () => {
    const csv = renderExportCsv(first);
    expect(csv).toContain(",'=Ben Synthetic,");
    expect(csv.split("\r\n")[0]).toMatch(/^schema_version,line_type,batch_id,/);
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});
