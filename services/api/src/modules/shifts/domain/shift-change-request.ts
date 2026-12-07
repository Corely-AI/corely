import type {
  PlannedShift,
  RosterPeriod,
  ShiftRequestDraft,
  ShiftRequestRejection,
} from "@corely/contracts";
import { assignShift } from "./shift-assignment";
import { isEligible } from "./shift-conflicts";

/**
 * SHIFT-04 rules for open-shift claims and swaps proposed through Requests. Pure and
 * deterministic: the same roster, proposal and instant always give the same outcome.
 */
export class ShiftRequestRejected extends Error {
  constructor(
    readonly reason: ShiftRequestRejection,
    message: string
  ) {
    super(message);
    this.name = "ShiftRequestRejected";
  }
}

/** One staff reference the approved request sets on a shift. */
export interface ShiftRequestAssignment {
  shiftId: string;
  staffId: string;
}

export interface ShiftProposalInput {
  draft: ShiftRequestDraft;
  requesterStaffId: string;
  /** The shifts the proposal is checked against (a publication, or the working draft). */
  shifts: readonly PlannedShift[];
  eligibility: RosterPeriod["eligibility"];
  /** ISO instant; shifts that already started cannot be claimed or swapped. */
  now: string;
}

function requireShift(shifts: readonly PlannedShift[], shiftId: string, now: string): PlannedShift {
  const shift = shifts.find((candidate) => candidate.id === shiftId);
  if (!shift) {
    throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The shift is not part of the roster");
  }
  assertShiftNotStarted(shift, now);
  return shift;
}

export function assertShiftNotStarted(shift: PlannedShift, now: string): void {
  if (Date.parse(shift.startsAt) <= Date.parse(now)) {
    throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The shift has already started");
  }
}

function requireEligible(
  eligibility: RosterPeriod["eligibility"],
  shift: PlannedShift,
  staffId: string
): void {
  if (!isEligible(eligibility, shift.label, staffId)) {
    throw new ShiftRequestRejected(
      "ASSIGNMENT_BLOCKED",
      "The staff member is not eligible for this position"
    );
  }
}

/**
 * Checks that the proposal still fits `shifts` and returns the assignments approving it would
 * make: a claim needs an open shift; a swap needs the requester's own shift and, for an
 * exchange, the counterpart's own shift. Eligibility applies to every new assignee.
 */
export function shiftProposalAssignments(input: ShiftProposalInput): ShiftRequestAssignment[] {
  const { draft, requesterStaffId, shifts, eligibility, now } = input;
  const shift = requireShift(shifts, draft.shiftId, now);
  if (draft.kind === "SHIFT_CLAIM") {
    if (shift.staffId !== null) {
      throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The shift is no longer open");
    }
    requireEligible(eligibility, shift, requesterStaffId);
    return [{ shiftId: shift.id, staffId: requesterStaffId }];
  }
  if (shift.staffId !== requesterStaffId) {
    throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The shift is no longer assigned to you");
  }
  if (draft.counterpartStaffId === requesterStaffId) {
    throw new ShiftRequestRejected("ASSIGNMENT_BLOCKED", "Choose a colleague for the swap");
  }
  requireEligible(eligibility, shift, draft.counterpartStaffId);
  const assignments = [{ shiftId: shift.id, staffId: draft.counterpartStaffId }];
  if (draft.counterpartShiftId) {
    const other = requireShift(shifts, draft.counterpartShiftId, now);
    if (other.id === shift.id || other.staffId !== draft.counterpartStaffId) {
      throw new ShiftRequestRejected(
        "SHIFT_UNAVAILABLE",
        "The colleague's shift is no longer assigned to them"
      );
    }
    requireEligible(eligibility, other, requesterStaffId);
    assignments.push({ shiftId: other.id, staffId: requesterStaffId });
  }
  return assignments;
}

/**
 * Preconditions for applying an approved request to the working draft. The draft must equal the
 * requested publication: an archived period, a newer publication or unpublished draft edits
 * (which publishing would release unreviewed) all refuse the change.
 */
export function assertApplicable(period: RosterPeriod, draft: ShiftRequestDraft): void {
  if (period.status === "ARCHIVED") {
    throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The roster period is archived");
  }
  if (period.publishedVersion !== draft.publicationVersion) {
    throw new ShiftRequestRejected(
      "ROSTER_CHANGED",
      "The roster was republished after the request was made"
    );
  }
  if (period.hasUnpublishedChanges) {
    throw new ShiftRequestRejected(
      "UNPUBLISHED_DRAFT_CHANGES",
      "Publish or undo the roster's draft changes before applying requests"
    );
  }
}

/** Applies the assignments to the working draft (one version step per changed shift). */
export function applyShiftRequest(
  period: RosterPeriod,
  assignments: readonly ShiftRequestAssignment[],
  now: string
): RosterPeriod {
  return assignments.reduce(
    (current, assignment) =>
      assignShift(current, assignment.shiftId, assignment.staffId, now).period,
    period
  );
}
