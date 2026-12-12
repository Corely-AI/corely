import type { PlannedShift, RosterPeriod } from "@corely/contracts";
import { findShift, replaceShift, type PlannedShiftFields } from "./roster-period";

/** Explicit copy keeps the civil fields exact under the API's non-strict compiler. */
function withStaff(shift: PlannedShift, staffId: string | null): PlannedShiftFields {
  return {
    date: shift.date,
    startTime: shift.startTime,
    endTime: shift.endTime,
    label: shift.label,
    staffId,
    note: shift.note,
  };
}

export interface ShiftAssignmentChange {
  period: RosterPeriod;
  previous: PlannedShift;
  shift: PlannedShift;
}

/**
 * Sets (or replaces) the staff reference of a draft shift. Conflict rules are evaluated by the
 * caller with `evaluateShiftConflicts` before this change is saved.
 */
export function assignShift(
  period: RosterPeriod,
  shiftId: string,
  staffId: string,
  now: string
): ShiftAssignmentChange {
  const current = findShift(period, shiftId);
  return replaceShift(period, shiftId, withStaff(current, staffId), now);
}

/** Turns a draft shift back into an open shift (`staffId: null`). */
export function unassignShift(
  period: RosterPeriod,
  shiftId: string,
  now: string
): ShiftAssignmentChange {
  const current = findShift(period, shiftId);
  return replaceShift(period, shiftId, withStaff(current, null), now);
}
