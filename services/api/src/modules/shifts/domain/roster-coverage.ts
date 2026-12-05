import type {
  CoverageRequirement,
  CoverageRequirementStatus,
  PlannedShift,
  RosterCoverage,
  RosterPeriod,
  ShiftConflict,
  ShiftConflictList,
} from "@corely/contracts";
import {
  evaluateShiftConflicts,
  hasBlockingConflict,
  labelKey,
  type RosterShiftRef,
  type StaffAvailabilityFacts,
} from "./shift-conflicts";
import { windowContains } from "./time-windows";

/** A shift counts for a requirement when the labels match and it spans the whole requirement. */
export function shiftMatchesRequirement(
  shift: Pick<PlannedShift, "label" | "startsAt" | "endsAt">,
  requirement: Pick<CoverageRequirement, "label" | "startsAt" | "endsAt">
): boolean {
  return (
    labelKey(shift.label) === labelKey(requirement.label) &&
    windowContains(
      { startAt: shift.startsAt, endAt: shift.endsAt },
      { startAt: requirement.startsAt, endAt: requirement.endsAt }
    )
  );
}

export interface RosterCoverageInput {
  period: RosterPeriod;
  /** Facts per assigned staff id; a missing entry means the staff member is unknown. */
  staff: ReadonlyMap<string, StaffAvailabilityFacts>;
  /** Assigned shifts of other non-archived periods in the workspace (cross-period overlap). */
  otherShifts: readonly RosterShiftRef[];
  evaluatedAt: string;
}

/** Conflicts of every assigned shift in the period's working draft. */
export function evaluatePeriodConflicts(
  input: Omit<RosterCoverageInput, "evaluatedAt">
): Map<string, ShiftConflict[]> {
  const { period } = input;
  const rosterShifts: RosterShiftRef[] = [
    ...period.shifts.map((shift) => ({ ...shift, periodId: period.id })),
    ...input.otherShifts,
  ];
  const result = new Map<string, ShiftConflict[]>();
  for (const shift of period.shifts) {
    if (!shift.staffId) {
      continue;
    }
    result.set(
      shift.id,
      evaluateShiftConflicts({
        shift,
        periodId: period.id,
        staffId: shift.staffId,
        rosterShifts,
        eligibility: period.eligibility,
        staff: input.staff.get(shift.staffId) ?? null,
      })
    );
  }
  return result;
}

/**
 * Deterministic coverage of a working draft: per requirement, assigned shifts without blocking
 * conflicts count as coverage; blocked and open shifts are reported but never counted.
 */
export function evaluateRosterCoverage(input: RosterCoverageInput): RosterCoverage {
  const { period } = input;
  const conflicts = evaluatePeriodConflicts(input);
  const requirements: CoverageRequirementStatus[] = [...period.coverageRequirements]
    .sort(
      (first, second) =>
        first.startsAt.localeCompare(second.startsAt) ||
        labelKey(first.label).localeCompare(labelKey(second.label)) ||
        first.id.localeCompare(second.id)
    )
    .map((requirement) => {
      const matching = period.shifts.filter((shift) => shiftMatchesRequirement(shift, requirement));
      const ids = (filter: (shift: PlannedShift) => boolean) =>
        matching.filter(filter).map((shift) => shift.id);
      const blockedIds = ids(
        (shift) => !!shift.staffId && hasBlockingConflict(conflicts.get(shift.id) ?? [])
      );
      const assignedIds = ids((shift) => !!shift.staffId && !blockedIds.includes(shift.id));
      const openIds = ids((shift) => !shift.staffId);
      const { id, ...fields } = requirement;
      return {
        ...fields,
        requirementId: id,
        assigned: assignedIds.length,
        blocked: blockedIds.length,
        open: openIds.length,
        gap: Math.max(0, requirement.required - assignedIds.length),
        surplus: Math.max(0, assignedIds.length - requirement.required),
        status: assignedIds.length >= requirement.required ? "COVERED" : "UNDERSTAFFED",
        assignedShiftIds: assignedIds,
        blockedShiftIds: blockedIds,
        openShiftIds: openIds,
      };
    });
  const shiftConflicts: ShiftConflictList[] = period.shifts.flatMap((shift) => {
    const list = conflicts.get(shift.id) ?? [];
    return shift.staffId && list.length > 0
      ? [{ shiftId: shift.id, staffId: shift.staffId, conflicts: list }]
      : [];
  });
  const sum = (pick: (status: CoverageRequirementStatus) => number) =>
    requirements.reduce((total, status) => total + pick(status), 0);
  return {
    periodId: period.id,
    periodVersion: period.version,
    timezone: period.timezone,
    evaluatedAt: input.evaluatedAt,
    requirements,
    shiftConflicts,
    totals: {
      requirements: requirements.length,
      requirementsWithGap: requirements.filter((status) => status.gap > 0).length,
      required: sum((status) => status.required),
      assigned: sum((status) => Math.min(status.assigned, status.required)),
      open: sum((status) => status.open),
      gap: sum((status) => status.gap),
      shifts: period.shifts.length,
      openShifts: period.shifts.filter((shift) => !shift.staffId).length,
      shiftsWithBlockingConflicts: shiftConflicts.filter((entry) =>
        hasBlockingConflict(entry.conflicts)
      ).length,
      shiftsWithWarnings: shiftConflicts.filter((entry) => !hasBlockingConflict(entry.conflicts))
        .length,
    },
    method: "deterministic-rules",
  };
}
