import { createHash } from "node:crypto";
import type {
  TimeExportBatch,
  TimeExportLine,
  TimeExportOverview,
  TimeExportPeriod,
  TimePeriodBlocker,
  TimePeriodEvent,
  TimePeriodList,
  TimePeriodReopenReason,
  TimePeriodStatus,
  TimePeriodView,
  TimePeriodWarning,
} from "@corely/contracts";
import type { TimeApiState } from "./time-mock";

// Synthetic period review and export state (TIME-03) on top of the Time API double.
type Day = { workDate: string; workedSeconds: number; breakSeconds: number; recordIds: string[] };
type Snapshot = {
  id: string;
  staffId: string;
  approvalVersion: number;
  hash: string;
  days: Day[];
  workedSeconds: number;
  breakSeconds: number;
  approvedAt: string;
};
type Stored = {
  status: TimePeriodStatus;
  version: number;
  latestApprovalVersion: number;
  history: TimePeriodEvent[];
  returnNote: string | null;
  returnedAt: string | null;
};
export type MockResponse = {
  status?: number;
  json?: unknown;
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
};

const REVIEWER = "user-morgan";
const conflict = (code: string): MockResponse => ({
  status: 409,
  json: { message: "Synthetic conflict", code },
});

export class TimePeriodMock {
  stored = new Map<string, Stored>();
  snapshots: Snapshot[] = [];
  batches: TimeExportBatch[] = [];
  private minute = 0;

  constructor(
    private readonly api: TimeApiState,
    private readonly staff: Array<{ staffId: string; displayName: string }>
  ) {}

  private now() {
    this.minute += 1;
    return new Date(Date.parse("2026-11-30T09:00:00.000Z") + this.minute * 60_000).toISOString();
  }

  private period(staffId: string): Stored {
    const current = this.stored.get(staffId) ?? {
      status: "open",
      version: 0,
      latestApprovalVersion: 0,
      history: [],
      returnNote: null,
      returnedAt: null,
    };
    this.stored.set(staffId, current);
    return current;
  }

  private content(staffId: string) {
    const days: Day[] =
      staffId === "staff-ada"
        ? this.api.days().map((day) => ({
            workDate: day.workDate,
            workedSeconds: day.workedSeconds,
            breakSeconds: day.breakSeconds,
            recordIds: day.records.map((record) => record.id),
          }))
        : [];
    const records = staffId === "staff-ada" ? this.api.records : [];
    const hash = createHash("sha256")
      .update(JSON.stringify({ days, records: records.map((item) => [item.id, item.effective]) }))
      .digest("hex");
    const sum = (field: "workedSeconds" | "breakSeconds") =>
      days.reduce((total, day) => total + day[field], 0);
    return { days, hash, workedSeconds: sum("workedSeconds"), breakSeconds: sum("breakSeconds") };
  }

  private checks(staffId: string) {
    const records = staffId === "staff-ada" ? this.api.records : [];
    const blockers: TimePeriodBlocker[] = [];
    const warnings: TimePeriodWarning[] = [];
    for (const item of records) {
      if (item.pendingCorrectionId) {
        blockers.push({
          code: "pendingCorrection",
          recordId: item.id,
          correctionId: item.pendingCorrectionId,
          workDate: item.workDate,
        });
      }
      for (const code of ["running", "invalid", "reviewRequired"] as const) {
        if (item.flags.includes(code)) {
          blockers.push({ code, recordId: item.id, correctionId: null, workDate: item.workDate });
        }
      }
      for (const code of ["overlapping", "breakOutsideWork"] as const) {
        if (item.flags.includes(code)) {
          warnings.push({ code, recordId: item.id, workDate: item.workDate });
        }
      }
    }
    return { blockers, warnings };
  }

  private latest(staffId: string) {
    const period = this.period(staffId);
    return (
      this.snapshots.find(
        (item) => item.staffId === staffId && item.approvalVersion === period.latestApprovalVersion
      ) ?? null
    );
  }

  private batchOf(snapshotId: string) {
    return this.batches.find((batch) =>
      batch.periods.some((item) => item.snapshotId === snapshotId)
    );
  }

  /** Reopen an approved period whose content no longer matches its latest snapshot. */
  reopen(staffId: string, reasonCode: TimePeriodReopenReason) {
    const period = this.period(staffId);
    const snapshot = this.latest(staffId);
    if (period.status !== "approved" || snapshot?.hash === this.content(staffId).hash) {
      return;
    }
    period.status = "changedAfterApproval";
    period.version += 1;
    period.history.push({
      type: "reopened",
      at: this.now(),
      by: null,
      periodVersion: period.version,
      approvalVersion: null,
      reasonCode,
      note: null,
    });
  }

  view(staffId: string, month: string, own: boolean): TimePeriodView {
    this.reopen(staffId, "sourceChanged");
    const period = this.period(staffId);
    const content = this.content(staffId);
    const snapshot = this.latest(staffId);
    return {
      staffId,
      month,
      timeZone: "Europe/Berlin",
      status: period.status,
      version: period.version,
      contentHash: content.hash,
      workedSeconds: content.workedSeconds,
      breakSeconds: content.breakSeconds,
      ...this.checks(staffId),
      latestApproval: snapshot
        ? {
            approvalVersion: snapshot.approvalVersion,
            snapshotId: snapshot.id,
            snapshotHash: snapshot.hash,
            approvedBy: REVIEWER,
            approvedAt: snapshot.approvedAt,
            workedSeconds: snapshot.workedSeconds,
            breakSeconds: snapshot.breakSeconds,
            exportedBatchId: this.coveringBatch(snapshot),
          }
        : null,
      returnNote: period.status === "returned" ? period.returnNote : null,
      returnedAt: period.status === "returned" ? period.returnedAt : null,
      history: period.history,
      canReview: !own,
      ownPeriod: own,
    };
  }

  private approve(staffId: string, body: Record<string, unknown>): MockResponse {
    const period = this.period(staffId);
    const content = this.content(staffId);
    const { blockers, warnings } = this.checks(staffId);
    const acknowledged = (body.acknowledgedWarnings as string[] | undefined) ?? [];
    if (body.version !== period.version || period.status === "approved") {
      return conflict("Time:PeriodVersionConflict");
    }
    if (body.contentHash !== content.hash) {
      return conflict("Time:PeriodContentChanged");
    }
    if (blockers.length > 0) {
      return conflict("Time:PeriodBlocked");
    }
    if (warnings.some((item) => !acknowledged.includes(item.recordId))) {
      return conflict("Time:PeriodWarningsNotAcknowledged");
    }
    const approvalVersion = period.latestApprovalVersion + 1;
    const approvedAt = this.now();
    this.snapshots.push({
      id: `snap-${staffId}-${approvalVersion}`,
      staffId,
      approvalVersion,
      hash: content.hash,
      days: content.days,
      workedSeconds: content.workedSeconds,
      breakSeconds: content.breakSeconds,
      approvedAt,
    });
    Object.assign(period, {
      status: "approved",
      version: period.version + 1,
      latestApprovalVersion: approvalVersion,
    });
    period.history.push({
      type: "approved",
      at: approvedAt,
      by: REVIEWER,
      periodVersion: period.version,
      approvalVersion,
      reasonCode: null,
      note: null,
    });
    return { json: this.view(staffId, "2026-11", false) };
  }

  private returnPeriod(staffId: string, body: Record<string, unknown>): MockResponse {
    const period = this.period(staffId);
    if (
      body.version !== period.version ||
      !["open", "changedAfterApproval"].includes(period.status)
    ) {
      return conflict("Time:PeriodVersionConflict");
    }
    const at = this.now();
    Object.assign(period, {
      status: "returned",
      version: period.version + 1,
      returnNote: body.note,
      returnedAt: at,
    });
    period.history.push({
      type: "returned",
      at,
      by: REVIEWER,
      periodVersion: period.version,
      approvalVersion: null,
      reasonCode: null,
      note: body.note as string,
    });
    return { json: this.view(staffId, "2026-11", false) };
  }

  private name(staffId: string) {
    return this.staff.find((item) => item.staffId === staffId)?.displayName ?? staffId;
  }

  /** The earlier export of a staff member: last snapshot and latest line per work date. */
  private previous(staffId: string) {
    let result: { snapshot: Snapshot; batchId: string; lines: Map<string, string> } | null = null;
    for (const batch of [...this.batches].sort((a, b) => a.sequence - b.sequence)) {
      const item = batch.periods.find((value) => value.staffId === staffId);
      const snapshot = this.snapshots.find((value) => value.id === item?.snapshotId);
      if (!item || !snapshot) {
        continue;
      }
      const lines: Map<string, string> = new Map(result?.lines ?? []);
      for (const line of batch.lines.filter((value) => value.staffId === staffId)) {
        lines.set(line.workDate, `${batch.id}|${line.lineId}`);
      }
      result = { snapshot, batchId: batch.id, lines };
    }
    return result;
  }

  /** Approved snapshots not exported yet (with or without per-day changes). */
  private pending() {
    return this.staff
      .map((member) => ({ member, period: this.period(member.staffId) }))
      .filter(({ period }) => period.status === "approved")
      .map(({ member }) => this.latest(member.staffId) as Snapshot)
      .filter((snapshot) => !this.batchOf(snapshot.id));
  }

  /** True when the snapshot's per-day totals differ from the last exported ones. */
  private hasDelta(snapshot: Snapshot) {
    const previous = this.previous(snapshot.staffId);
    if (!previous) {
      return true;
    }
    const key = (days: Day[]) =>
      JSON.stringify(
        days
          .filter((day) => day.workedSeconds || day.breakSeconds)
          .map((day) => [day.workDate, day.workedSeconds, day.breakSeconds])
      );
    return key(snapshot.days) !== key(previous.snapshot.days);
  }

  private ready() {
    return this.pending().filter((snapshot) => this.hasDelta(snapshot));
  }

  /** The batch that covers a snapshot: its own, or the earlier one it matches unchanged. */
  private coveringBatch(snapshot: Snapshot) {
    const own = this.batchOf(snapshot.id)?.id;
    if (own) {
      return own;
    }
    return this.hasDelta(snapshot) ? null : (this.previous(snapshot.staffId)?.batchId ?? null);
  }

  overview(month: string): TimeExportOverview {
    return {
      month,
      timeZone: "Europe/Berlin",
      ready: this.ready().map((snapshot) => {
        const previous = this.previous(snapshot.staffId);
        return {
          staffId: snapshot.staffId,
          staffName: this.name(snapshot.staffId),
          snapshotId: snapshot.id,
          snapshotHash: snapshot.hash,
          approvalVersion: snapshot.approvalVersion,
          approvedAt: snapshot.approvedAt,
          kind: previous ? "adjustment" : "period",
          previousBatchId: previous?.batchId ?? null,
          workedSeconds: snapshot.workedSeconds,
          breakSeconds: snapshot.breakSeconds,
        };
      }),
      notReady: this.staff
        .filter((member) => this.period(member.staffId).status !== "approved")
        .map((member) => ({
          staffId: member.staffId,
          staffName: member.displayName,
          status: this.period(member.staffId).status,
        })),
      unchanged: this.pending()
        .filter((snapshot) => !this.hasDelta(snapshot))
        .map((snapshot) => ({
          staffId: snapshot.staffId,
          staffName: this.name(snapshot.staffId),
          snapshotId: snapshot.id,
          approvalVersion: snapshot.approvalVersion,
          exportedBatchId: this.previous(snapshot.staffId)?.batchId ?? "",
        })),
      batches: [...this.batches].sort((a, b) => b.sequence - a.sequence),
      evaluatedAt: this.now(),
    };
  }

  private createExport(body: { month: string; snapshotIds: string[] }): MockResponse {
    const ready = this.ready();
    if (
      this.api.failures.has("export:notReady") ||
      body.snapshotIds.some((id) => !ready.some((item) => item.id === id))
    ) {
      this.api.failures.delete("export:notReady");
      return conflict("Time:ExportNotReady");
    }
    const sequence = this.batches.length + 1;
    const id = `batch-${sequence}`;
    const lines: TimeExportLine[] = [];
    const periods: TimeExportPeriod[] = [];
    for (const snapshot of ready.filter((item) => body.snapshotIds.includes(item.id))) {
      const previous = this.previous(snapshot.staffId);
      const before = new Map(previous?.snapshot.days.map((day) => [day.workDate, day]) ?? []);
      const now = new Map(snapshot.days.map((day) => [day.workDate, day]));
      const own: TimeExportLine[] = [];
      for (const workDate of [...new Set([...now.keys(), ...before.keys()])].sort()) {
        const workedSeconds =
          (now.get(workDate)?.workedSeconds ?? 0) - (before.get(workDate)?.workedSeconds ?? 0);
        const breakSeconds =
          (now.get(workDate)?.breakSeconds ?? 0) - (before.get(workDate)?.breakSeconds ?? 0);
        if (workedSeconds === 0 && breakSeconds === 0) {
          continue;
        }
        const lineNo = lines.length + own.length + 1;
        const [adjustsBatchId, adjustsLineId] = previous?.lines.get(workDate)?.split("|") ?? [];
        own.push({
          lineId: `${id}-${String(lineNo).padStart(4, "0")}`,
          lineNo,
          lineType: previous ? "adjustment" : "period",
          staffId: snapshot.staffId,
          staffName: this.name(snapshot.staffId),
          month: body.month,
          timeZone: "Europe/Berlin",
          workDate,
          workedSeconds,
          breakSeconds,
          sourceRecordIds: now.get(workDate)?.recordIds ?? [],
          snapshotId: snapshot.id,
          snapshotHash: snapshot.hash,
          approvalVersion: snapshot.approvalVersion,
          adjustsBatchId: previous ? (adjustsBatchId ?? previous.batchId) : null,
          adjustsLineId: previous ? (adjustsLineId ?? null) : null,
        });
      }
      lines.push(...own);
      periods.push({
        staffId: snapshot.staffId,
        staffName: this.name(snapshot.staffId),
        snapshotId: snapshot.id,
        snapshotHash: snapshot.hash,
        approvalVersion: snapshot.approvalVersion,
        kind: previous ? "adjustment" : "period",
        previousSnapshotId: previous?.snapshot.id ?? null,
        previousBatchId: previous?.batchId ?? null,
        lineCount: own.length,
        workedSeconds: own.reduce((sum, line) => sum + line.workedSeconds, 0),
        breakSeconds: own.reduce((sum, line) => sum + line.breakSeconds, 0),
      });
    }
    const batch: TimeExportBatch = {
      id,
      workspaceId: "workspace-a",
      month: body.month,
      sequence,
      schemaVersion: 1,
      timeZone: "Europe/Berlin",
      createdBy: REVIEWER,
      createdAt: this.now(),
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
    this.batches.push(batch);
    return { status: 201, json: batch };
  }

  private csv(batchId: string): MockResponse {
    const batch = this.batches.find((item) => item.id === batchId);
    if (!batch) {
      return { status: 404, json: { message: "Export batch not found" } };
    }
    const rows = batch.lines.map((line) =>
      [line.lineNo, line.lineType, line.staffName, line.workDate, line.workedSeconds].join(",")
    );
    return {
      body: ["line_no,line_type,staff_name,work_date,worked_seconds", ...rows].join("\r\n"),
      contentType: "text/csv; charset=utf-8",
    };
  }

  /** Period and export endpoints; null when the path is not one of them. */
  handle(
    path: string,
    method: string,
    month: string,
    body: Record<string, unknown> | null,
    reviewer: boolean
  ): MockResponse | null {
    if (path === "/time/me/period") {
      return { json: this.view("staff-ada", month, true) };
    }
    const forbidden = { status: 403, json: { message: "Synthetic: missing permission" } };
    if (path === "/time/periods") {
      const list: TimePeriodList = {
        month,
        items: [...this.stored.entries()].map(([staffId, period]) => ({
          staffId,
          status: period.status,
          version: period.version,
          latestApprovalVersion: period.latestApprovalVersion,
          exported: Boolean(this.latest(staffId) && this.batchOf(this.latest(staffId)!.id)),
        })),
      };
      return reviewer ? { json: list } : forbidden;
    }
    const period = /^\/time\/periods\/([^/]+)\/(\d{4}-\d{2})(?:\/(approve|return))?$/.exec(path);
    if (period) {
      const [, staffId, value, action] = period;
      if (!reviewer) {
        return forbidden;
      }
      if (action === "approve" && method === "POST") {
        return this.approve(staffId, body ?? {});
      }
      if (action === "return" && method === "POST") {
        return this.returnPeriod(staffId, body ?? {});
      }
      return { json: this.view(staffId, value, false) };
    }
    if (path === "/time/exports") {
      if (!reviewer) {
        return forbidden;
      }
      return method === "POST"
        ? this.createExport(body as { month: string; snapshotIds: string[] })
        : { json: this.overview(month) };
    }
    const csv = /^\/time\/exports\/([^/]+)\/csv$/.exec(path);
    if (csv) {
      return reviewer ? this.csv(csv[1]) : forbidden;
    }
    return null;
  }
}
