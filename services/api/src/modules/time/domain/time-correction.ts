import type {
  DecideTimeCorrection,
  RequestTimeCorrection,
  TimeCorrection,
} from "@corely/contracts";
import type { EffectiveRecord } from "./working-time";

/** A correction after the reviewer's decision. */
export type DecidedTimeCorrection = TimeCorrection & {
  status: "approved" | "rejected";
  decidedAt: string;
};

export type TimeRuleCode =
  | "record_not_found"
  | "record_voided"
  | "correction_pending"
  | "no_change"
  | "not_pending"
  | "stale"
  | "own_request";

/** Deterministic rule violation; the application maps it to an HTTP status. */
export class TimeRuleError extends Error {
  constructor(readonly code: TimeRuleCode) {
    super(code);
    this.name = "TimeRuleError";
  }
}

export interface CorrectionRequestContext {
  id: string;
  workspaceId: string;
  staffId: string;
  requestedBy: string;
  now: string;
}

/** Build a pending correction for the requester's own effective record. */
export function requestCorrection(
  input: RequestTimeCorrection,
  target: EffectiveRecord | null,
  ctx: CorrectionRequestContext
): TimeCorrection {
  const base = {
    id: ctx.id,
    workspaceId: ctx.workspaceId,
    staffId: ctx.staffId,
    reason: input.reason,
    status: "pending" as const,
    requestedBy: ctx.requestedBy,
    requestedAt: ctx.now,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
  };
  if (input.kind === "add") {
    return {
      ...base,
      recordId: null,
      kind: "add",
      proposed: { startAt: input.startAt, endAt: input.endAt, type: input.type },
      original: null,
      basedOnRevision: null,
    };
  }
  if (!target || target.staffId !== ctx.staffId) {
    throw new TimeRuleError("record_not_found");
  }
  if (target.voided) {
    throw new TimeRuleError("record_voided");
  }
  if (target.pendingCorrectionId) {
    throw new TimeRuleError("correction_pending");
  }
  const revisions = target.record?.revisions;
  const basedOnRevision = revisions ? revisions[revisions.length - 1].revision : null;
  if (input.kind === "void") {
    return {
      ...base,
      recordId: target.id,
      kind: "void",
      proposed: null,
      original: target.effective,
      basedOnRevision,
    };
  }
  const proposed = { startAt: input.startAt, endAt: input.endAt, type: input.type };
  const current = target.effective;
  if (
    !target.reviewRequired &&
    Date.parse(current.startAt) === Date.parse(proposed.startAt) &&
    current.endAt !== null &&
    Date.parse(current.endAt) === Date.parse(proposed.endAt) &&
    current.type === proposed.type
  ) {
    throw new TimeRuleError("no_change");
  }
  return {
    ...base,
    recordId: target.id,
    kind: "adjust",
    proposed,
    original: current,
    basedOnRevision,
  };
}

/** Record a reviewer decision. The requester can never decide their own request. */
export function decideCorrection(
  correction: TimeCorrection,
  input: DecideTimeCorrection,
  reviewerUserId: string,
  now: string
): DecidedTimeCorrection {
  if (correction.status !== "pending") {
    throw new TimeRuleError("not_pending");
  }
  if (correction.version !== input.version) {
    throw new TimeRuleError("stale");
  }
  if (correction.requestedBy === reviewerUserId) {
    throw new TimeRuleError("own_request");
  }
  return {
    ...correction,
    status: input.decision === "approve" ? "approved" : "rejected",
    decidedBy: reviewerUserId,
    decidedAt: now,
    decisionNote: input.note,
    version: correction.version + 1,
  };
}
