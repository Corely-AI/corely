import type {
  PlannedShift,
  ShiftConflict,
  ShiftConflictCode,
  ShiftConflictSource,
  ShiftEligibility,
} from "@corely/contracts";
import { intersectWindows, uncoveredParts, windowOverlap, type TimeWindow } from "./time-windows";

/** Codes that prevent an assignment; the others are warnings that need acknowledgement. */
export const BLOCKING_SHIFT_CONFLICTS: ReadonlySet<ShiftConflictCode> = new Set([
  "OVERLAP",
  "APPROVED_ABSENCE",
  "ARCHIVED_STAFF",
  "NOT_ELIGIBLE",
]);

const codeOrder: readonly ShiftConflictCode[] = [
  "ARCHIVED_STAFF",
  "NOT_ELIGIBLE",
  "APPROVED_ABSENCE",
  "OVERLAP",
  "PATTERN_NOT_EFFECTIVE",
  "OUTSIDE_WORKING_PATTERN",
];

const messages: Record<ShiftConflictCode, string> = {
  OVERLAP: "Overlaps another planned shift of the same staff member",
  APPROVED_ABSENCE: "Overlaps an approved absence recorded in People",
  ARCHIVED_STAFF: "The staff member is archived or not part of this workspace",
  NOT_ELIGIBLE: "The staff member is not eligible for this position",
  OUTSIDE_WORKING_PATTERN: "Part of the shift is outside the published working hours",
  PATTERN_NOT_EFFECTIVE: "No published working pattern is in effect for part of the shift",
};

/**
 * Neutral availability facts for one staff member (from People through Shifts' port). Absence
 * blocks carry a People record id only — never kind, reason or notes.
 */
export interface StaffAvailabilityFacts {
  staffId: string;
  /** Exists in the workspace and is not archived. */
  active: boolean;
  /** False when People has no published working pattern; pattern rules are then skipped. */
  patternConfigured: boolean;
  workingWindows: readonly TimeWindow[];
  effectiveWindows: readonly TimeWindow[];
  unavailableBlocks: readonly (TimeWindow & { sourceId: string })[];
}

/** Any planned shift of the workspace (current period or another non-archived period). */
export type RosterShiftRef = Pick<PlannedShift, "id" | "staffId" | "startsAt" | "endsAt"> & {
  periodId: string;
};

export interface ShiftConflictInput {
  shift: Pick<PlannedShift, "id" | "label" | "startsAt" | "endsAt">;
  periodId: string;
  staffId: string;
  /** Shifts to check for same-staff overlap; the evaluated shift itself is ignored by id. */
  rosterShifts: readonly RosterShiftRef[];
  eligibility: readonly ShiftEligibility[];
  /** `null` when the staff member is unknown in this workspace. */
  staff: StaffAvailabilityFacts | null;
}

/** Label comparison used by eligibility and coverage requirements. */
export function labelKey(label: string): string {
  return label.trim().toLocaleLowerCase("en");
}

/** No entry for the label ⇒ any active staff member is eligible. */
export function isEligible(
  eligibility: readonly ShiftEligibility[],
  label: string,
  staffId: string
): boolean {
  const entry = eligibility.find((candidate) => labelKey(candidate.label) === labelKey(label));
  return !entry || entry.staffIds.includes(staffId);
}

function conflict(
  code: ShiftConflictCode,
  source: Omit<ShiftConflictSource, "periodId"> & { periodId?: string | null },
  window: TimeWindow | null
): ShiftConflict {
  return {
    code,
    severity: BLOCKING_SHIFT_CONFLICTS.has(code) ? "BLOCKING" : "WARNING",
    message: messages[code],
    source: { type: source.type, id: source.id, periodId: source.periodId ?? null },
    startsAt: window?.startAt ?? null,
    endsAt: window?.endAt ?? null,
  };
}

/**
 * Deterministic conflict rules for assigning `staffId` to `shift` (real, DST-aware instants, so
 * overnight shifts and DST nights need no special casing). Pure: the same facts always give the
 * same, stably ordered result. Reused by coverage, candidate lists, assignment commands and
 * later claim/swap rechecks.
 */
export function evaluateShiftConflicts(input: ShiftConflictInput): ShiftConflict[] {
  const { shift, staffId, staff } = input;
  const interval: TimeWindow = { startAt: shift.startsAt, endAt: shift.endsAt };
  const found: ShiftConflict[] = [];

  if (!staff || !staff.active) {
    found.push(conflict("ARCHIVED_STAFF", { type: "people.staff", id: staffId }, null));
  }
  if (!isEligible(input.eligibility, shift.label, staffId)) {
    found.push(
      conflict("NOT_ELIGIBLE", { type: "shifts.eligibility", id: labelKey(shift.label) }, null)
    );
  }
  for (const other of input.rosterShifts) {
    if (other.id === shift.id || other.staffId !== staffId) {
      continue;
    }
    const overlap = windowOverlap(interval, { startAt: other.startsAt, endAt: other.endsAt });
    if (overlap) {
      found.push(
        conflict(
          "OVERLAP",
          { type: "shifts.shift", id: other.id, periodId: other.periodId },
          overlap
        )
      );
    }
  }
  if (staff) {
    for (const block of staff.unavailableBlocks) {
      const overlap = windowOverlap(interval, block);
      if (overlap) {
        found.push(
          conflict("APPROVED_ABSENCE", { type: "people.absence", id: block.sourceId }, overlap)
        );
      }
    }
    if (staff.patternConfigured) {
      const pattern = { type: "people.working-pattern" as const, id: staffId };
      const notEffective = uncoveredParts(interval, staff.effectiveWindows);
      if (notEffective.length > 0) {
        found.push(conflict("PATTERN_NOT_EFFECTIVE", pattern, spanOf(notEffective)));
      }
      // Working hours are only judged where a pattern is in effect.
      const outside = intersectWindows(
        uncoveredParts(interval, staff.workingWindows),
        staff.effectiveWindows
      );
      if (outside.length > 0) {
        found.push(conflict("OUTSIDE_WORKING_PATTERN", pattern, spanOf(outside)));
      }
    }
  }
  return sortConflicts(found);
}

/** First start to last end of non-empty, sorted windows. */
function spanOf(windows: readonly TimeWindow[]): TimeWindow {
  return { startAt: windows[0].startAt, endAt: windows[windows.length - 1].endAt };
}

export function sortConflicts(conflicts: readonly ShiftConflict[]): ShiftConflict[] {
  return [...conflicts].sort(
    (first, second) =>
      (first.severity === second.severity ? 0 : first.severity === "BLOCKING" ? -1 : 1) ||
      codeOrder.indexOf(first.code) - codeOrder.indexOf(second.code) ||
      (first.startsAt ?? "").localeCompare(second.startsAt ?? "") ||
      first.source.id.localeCompare(second.source.id)
  );
}

export function hasBlockingConflict(conflicts: readonly ShiftConflict[]): boolean {
  return conflicts.some((candidate) => candidate.severity === "BLOCKING");
}

export type AssignmentDecision = "ALLOWED" | "BLOCKED" | "WARNINGS_UNACKNOWLEDGED";

/** Blocking conflicts always reject; warnings pass only when explicitly acknowledged. */
export function assignmentDecision(
  conflicts: readonly ShiftConflict[],
  acknowledgeWarnings: boolean
): AssignmentDecision {
  if (hasBlockingConflict(conflicts)) {
    return "BLOCKED";
  }
  return conflicts.length > 0 && !acknowledgeWarnings ? "WARNINGS_UNACKNOWLEDGED" : "ALLOWED";
}
