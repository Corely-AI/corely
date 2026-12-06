import { createHash } from "node:crypto";
import type {
  ApproveTimePeriodInput,
  ReturnTimePeriod,
  TimeCorrection,
  TimePeriod,
  TimePeriodBlocker,
  TimePeriodContent,
  TimePeriodEvent,
  TimePeriodReopenReason,
  TimePeriodSnapshot,
  TimePeriodStatus,
  TimePeriodWarning,
  TimeRecordView,
  TimeSnapshotRecord,
} from "@corely/contracts";
import { localDateOf } from "./time-zone";
import {
  decisionOrder,
  EVALUATION_MARGIN_MS,
  manualRecordId,
  summarizeDays,
  type EffectiveRecord,
} from "./working-time";

export type TimePeriodRuleCode =
  | "stale"
  | "already_approved"
  | "not_returnable"
  | "blocked"
  | "content_changed"
  | "warnings_not_acknowledged"
  | "own_period";

/** Deterministic period rule violation with optional safe details for the client. */
export class TimePeriodRuleError extends Error {
  constructor(
    readonly code: TimePeriodRuleCode,
    readonly details: Record<string, unknown> = {}
  ) {
    super(code);
    this.name = "TimePeriodRuleError";
  }
}

export const periodKey = (staffId: string, month: string) => `${staffId}:${month}`;
export const snapshotId = (staffId: string, month: string, approvalVersion: number) =>
  `${staffId}:${month}:v${approvalVersion}`;

/** Implicit open period (no stored row yet). */
export function openPeriod(workspaceId: string, staffId: string, month: string): TimePeriod {
  return {
    id: periodKey(staffId, month),
    workspaceId,
    staffId,
    month,
    status: "open",
    version: 0,
    latestApprovalVersion: 0,
    history: [],
  };
}

export interface PeriodEvaluation {
  content: TimePeriodContent;
  contentHash: string;
  blockers: TimePeriodBlocker[];
  warnings: TimePeriodWarning[];
}

/**
 * Export-relevant projection of a period: effective intervals, counted seconds and per-day
 * totals in the zone. Provenance (source revision numbers and hashes, applied correction ids) is
 * stored in the snapshot but not hashed, so a description-only Clockify edit or a correction that
 * changes nothing never reopens an approved period.
 */
function exportRelevant(content: TimePeriodContent) {
  return {
    schemaVersion: content.schemaVersion,
    staffId: content.staffId,
    month: content.month,
    timeZone: content.timeZone,
    records: content.records.map((record) => ({
      recordId: record.recordId,
      workDate: record.workDate,
      type: record.type,
      startAt: record.startAt,
      endAt: record.endAt,
      countedSeconds: record.countedSeconds,
      excluded: record.excluded,
    })),
    days: content.days.map((day) => ({
      workDate: day.workDate,
      workedSeconds: day.workedSeconds,
      breakSeconds: day.breakSeconds,
    })),
  };
}

export const hashContent = (content: TimePeriodContent) =>
  createHash("sha256")
    .update(JSON.stringify(exportRelevant(content)))
    .digest("hex");

/** Stored history is capped: the first event and the latest ones are kept. */
export const PERIOD_HISTORY_LIMIT = 500;

function withEvent(history: TimePeriodEvent[], item: TimePeriodEvent): TimePeriodEvent[] {
  const next = [...history, item];
  return next.length > PERIOD_HISTORY_LIMIT
    ? [next[0], ...next.slice(next.length - PERIOD_HISTORY_LIMIT + 1)]
    : next;
}

/** Voided and removed-at-source records leave the totals and never block or warn. */
const outOfPeriod = (view: TimeRecordView) =>
  view.flags.includes("voided") || view.flags.includes("removedAtSource");

function excludedReason(view: TimeRecordView): TimeSnapshotRecord["excluded"] {
  for (const flag of ["running", "invalid", "voided", "removedAtSource"] as const) {
    if (view.flags.includes(flag)) {
      return flag;
    }
  }
  return null;
}

/** Approved corrections that shape a record's effective value, in decision order. */
function appliedCorrections(recordId: string, corrections: TimeCorrection[]): string[] {
  return corrections
    .filter(
      (c) =>
        c.status === "approved" &&
        (c.recordId === recordId || (c.kind === "add" && manualRecordId(c.id) === recordId))
    )
    .sort(decisionOrder)
    .map((c) => c.id);
}

/**
 * Evaluate one staff month: canonical content (hashed for approval snapshots), blockers that
 * prevent approval and warnings that need explicit acknowledgement.
 * - Blockers: pending corrections touching the month, running, invalid and reviewRequired records.
 * - Warnings: overlapping and breakOutsideWork records that still count.
 * Voided and removed-at-source records produce neither: corrections on voided records are refused
 * and a removed entry cannot be fixed at the source, so they must not block approval forever.
 * `views` must be the evaluated records of this staff member (all months).
 */
export function evaluatePeriod(input: {
  staffId: string;
  month: string;
  timeZone: string;
  effective: EffectiveRecord[];
  views: TimeRecordView[];
  corrections: TimeCorrection[];
}): PeriodEvaluation {
  const { staffId, month, timeZone } = input;
  const byId = new Map(input.effective.map((item) => [item.id, item]));
  const views = input.views.filter(
    (view) => view.staffId === staffId && view.workDate.startsWith(month)
  );
  const records: TimeSnapshotRecord[] = views.map((view) => {
    const revisions = byId.get(view.id)?.record?.revisions;
    const current = revisions?.[revisions.length - 1];
    return {
      recordId: view.id,
      providerEntryId: view.source?.providerEntryId ?? null,
      sourceRevision: current?.revision ?? null,
      sourceRevisionHash: current?.hash ?? null,
      correctionIds: appliedCorrections(view.id, input.corrections),
      workDate: view.workDate,
      type: view.effective.type,
      startAt: view.effective.startAt,
      endAt: view.effective.endAt,
      countedSeconds: view.countedSeconds,
      excluded: excludedReason(view),
    };
  });
  const summary = summarizeDays(views);
  const content: TimePeriodContent = {
    schemaVersion: 1,
    staffId,
    month,
    timeZone,
    records,
    days: summary.days.map((day) => ({
      workDate: day.workDate,
      workedSeconds: day.workedSeconds,
      breakSeconds: day.breakSeconds,
      recordIds: day.records.map((record) => record.id),
    })),
    workedSeconds: summary.workedSeconds,
    breakSeconds: summary.breakSeconds,
  };
  const blockers: TimePeriodBlocker[] = [];
  for (const correction of input.corrections) {
    if (correction.staffId !== staffId || correction.status !== "pending") {
      continue;
    }
    const target = correction.recordId ? byId.get(correction.recordId) : undefined;
    if (target?.voided || target?.record?.removedAtSource) {
      continue;
    }
    const workDate = [
      correction.proposed?.startAt,
      correction.original?.startAt,
      target?.effective.startAt,
    ]
      .flatMap((instant) => (instant ? [localDateOf(instant, timeZone)] : []))
      .find((date) => date.startsWith(month));
    if (workDate) {
      blockers.push({
        code: "pendingCorrection",
        recordId: correction.recordId,
        correctionId: correction.id,
        workDate,
      });
    }
  }
  const warnings: TimePeriodWarning[] = [];
  for (const view of views.filter((item) => !outOfPeriod(item))) {
    for (const code of ["running", "invalid", "reviewRequired"] as const) {
      if (view.flags.includes(code)) {
        blockers.push({ code, recordId: view.id, correctionId: null, workDate: view.workDate });
      }
    }
    for (const code of ["overlapping", "breakOutsideWork"] as const) {
      if (view.flags.includes(code) && view.countedSeconds > 0) {
        warnings.push({ code, recordId: view.id, workDate: view.workDate });
      }
    }
  }
  return { content, contentHash: hashContent(content), blockers, warnings };
}

/** Review findings that invalidate approval even when export-relevant content is identical. */
export function hasNewReviewFindings(
  evaluation: PeriodEvaluation,
  snapshot: TimePeriodSnapshot
): boolean {
  const warningKey = ({ code, recordId, workDate }: TimePeriodWarning) =>
    JSON.stringify([code, recordId, workDate]);
  const acknowledged = new Set(snapshot.acknowledgedWarnings.map(warningKey));
  return (
    evaluation.blockers.some((blocker) => blocker.code === "reviewRequired") ||
    evaluation.warnings.some((warning) => !acknowledged.has(warningKey(warning)))
  );
}

const event = (
  period: TimePeriod,
  type: TimePeriodEvent["type"],
  at: string,
  extra: Partial<TimePeriodEvent> = {}
): TimePeriodEvent => ({
  type,
  at,
  by: null,
  periodVersion: period.version + 1,
  approvalVersion: null,
  reasonCode: null,
  note: null,
  ...extra,
});

const APPROVABLE: TimePeriodStatus[] = ["open", "returned", "changedAfterApproval"];
const RETURNABLE: TimePeriodStatus[] = ["open", "changedAfterApproval"];

/**
 * Approve a period: open, returned and changed-after-approval periods can be approved when no
 * blockers remain, the reviewer saw the current content and acknowledged every warning.
 * Returns the next period state and the new immutable snapshot.
 */
export function approvePeriod(
  period: TimePeriod,
  evaluation: PeriodEvaluation,
  input: ApproveTimePeriodInput,
  ctx: { workspaceId: string; reviewerUserId: string; ownPeriod: boolean; now: string }
): { period: TimePeriod; snapshot: TimePeriodSnapshot } {
  if (ctx.ownPeriod) {
    throw new TimePeriodRuleError("own_period");
  }
  if (period.version !== input.version) {
    throw new TimePeriodRuleError("stale");
  }
  if (!APPROVABLE.includes(period.status)) {
    throw new TimePeriodRuleError("already_approved");
  }
  if (evaluation.blockers.length > 0) {
    throw new TimePeriodRuleError("blocked", { blockers: evaluation.blockers });
  }
  if (evaluation.contentHash !== input.contentHash) {
    throw new TimePeriodRuleError("content_changed");
  }
  const acknowledged = new Set(input.acknowledgedWarnings);
  const missing = evaluation.warnings.filter((warning) => !acknowledged.has(warning.recordId));
  if (missing.length > 0) {
    throw new TimePeriodRuleError("warnings_not_acknowledged", { warnings: missing });
  }
  const approvalVersion = period.latestApprovalVersion + 1;
  const next: TimePeriod = {
    ...period,
    status: "approved",
    version: period.version + 1,
    latestApprovalVersion: approvalVersion,
    history: withEvent(
      period.history,
      event(period, "approved", ctx.now, { by: ctx.reviewerUserId, approvalVersion })
    ),
  };
  return {
    period: next,
    snapshot: {
      id: snapshotId(period.staffId, period.month, approvalVersion),
      workspaceId: ctx.workspaceId,
      staffId: period.staffId,
      month: period.month,
      approvalVersion,
      content: evaluation.content,
      snapshotHash: evaluation.contentHash,
      acknowledgedWarnings: evaluation.warnings,
      approvedBy: ctx.reviewerUserId,
      approvedAt: ctx.now,
    },
  };
}

/** Return a period to the employee with a required note. Approved periods cannot be returned. */
export function returnPeriod(
  period: TimePeriod,
  input: ReturnTimePeriod,
  ctx: { reviewerUserId: string; ownPeriod: boolean; now: string }
): TimePeriod {
  if (ctx.ownPeriod) {
    throw new TimePeriodRuleError("own_period");
  }
  if (period.version !== input.version) {
    throw new TimePeriodRuleError("stale");
  }
  if (!RETURNABLE.includes(period.status)) {
    throw new TimePeriodRuleError("not_returnable");
  }
  return {
    ...period,
    status: "returned",
    version: period.version + 1,
    history: withEvent(
      period.history,
      event(period, "returned", ctx.now, { by: ctx.reviewerUserId, note: input.note })
    ),
  };
}

/**
 * An approved period whose current content no longer matches its latest approval snapshot is
 * reopened as changedAfterApproval. The snapshot itself is kept unchanged. A different workspace
 * time zone is recorded as `timeZoneChanged`, whatever triggered the check. Returns null when
 * nothing changed or the period is not approved.
 */
export function reopenIfChanged(
  period: TimePeriod,
  approved: { hash: string; timeZone: string },
  current: { hash: string; timeZone: string; needsReview?: boolean },
  reason: TimePeriodReopenReason,
  ctx: { actorUserId: string | null; now: string }
): TimePeriod | null {
  if (
    period.status !== "approved" ||
    (approved.hash === current.hash &&
      approved.timeZone === current.timeZone &&
      !current.needsReview)
  ) {
    return null;
  }
  return {
    ...period,
    status: "changedAfterApproval",
    version: period.version + 1,
    history: withEvent(
      period.history,
      event(period, "reopened", ctx.now, {
        by: ctx.actorUserId,
        reasonCode: approved.timeZone !== current.timeZone ? "timeZoneChanged" : reason,
        approvalVersion: period.latestApprovalVersion,
      })
    ),
  };
}

/**
 * Months whose evaluation a change at these instants can affect: the local month of each instant
 * and of the instant ± the evaluation margin (overlap and work-period flags look across it).
 */
export function affectedMonths(instants: string[], timeZone: string): string[] {
  const months = new Set<string>();
  for (const instant of instants) {
    const at = Date.parse(instant);
    for (const offset of [-EVALUATION_MARGIN_MS, 0, EVALUATION_MARGIN_MS]) {
      months.add(localDateOf(at + offset, timeZone).slice(0, 7));
    }
  }
  return [...months].sort();
}

/** Latest return note of a returned period. */
export function latestReturn(period: TimePeriod): TimePeriodEvent | null {
  if (period.status !== "returned") {
    return null;
  }
  return [...period.history].reverse().find((item) => item.type === "returned") ?? null;
}
