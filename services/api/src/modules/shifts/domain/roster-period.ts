import {
  SHIFTS_LIMITS,
  type CreateRosterPeriod,
  type PlannedShift,
  type RosterPeriod,
  type RosterPublication,
} from "@corely/contracts";
import { civilDayCount, deriveShiftInterval } from "./shift-interval";
import { ShiftsRuleViolation } from "./shifts-rule-violation";

/** Normalized manager input for one planned shift (contract defaults applied). */
export interface PlannedShiftFields {
  date: string;
  startTime: string;
  endTime: string;
  label: string;
  staffId: string | null;
  note: string | null;
}
export interface RosterChangeContext {
  /** ISO timestamp of the change. */
  now: string;
  newId: () => string;
}

export function createRosterPeriod(
  input: CreateRosterPeriod,
  context: RosterChangeContext
): RosterPeriod {
  const days = civilDayCount(input.startDate, input.endDate);
  if (days < 1 || days > SHIFTS_LIMITS.periodDaysMax) {
    throw new ShiftsRuleViolation(
      "INVALID_PERIOD",
      `A roster period covers 1–${SHIFTS_LIMITS.periodDaysMax} civil days`
    );
  }
  return {
    id: context.newId(),
    name: input.name,
    timezone: input.timezone,
    startDate: input.startDate,
    endDate: input.endDate,
    status: "DRAFT",
    version: 1,
    publishedVersion: null,
    publishedAt: null,
    hasUnpublishedChanges: false,
    shifts: [],
    createdAt: context.now,
    updatedAt: context.now,
    archivedAt: null,
    coverageRequirements: [],
    eligibility: [],
  };
}

export function assertRosterEditable(period: RosterPeriod): void {
  if (period.status === "ARCHIVED") {
    throw new ShiftsRuleViolation("PERIOD_ARCHIVED", "Archived rosters cannot be changed");
  }
}

/** Stable order: real start, then label, then id. */
export function sortShifts(shifts: readonly PlannedShift[]): PlannedShift[] {
  return [...shifts].sort(
    (first, second) =>
      first.startsAt.localeCompare(second.startsAt) ||
      first.label.localeCompare(second.label) ||
      first.id.localeCompare(second.id)
  );
}

/** Validates one civil shift against the period and derives its real, DST-aware interval. */
export function planShift(
  period: Pick<RosterPeriod, "timezone" | "startDate" | "endDate">,
  fields: PlannedShiftFields,
  id: string
): PlannedShift {
  // A shift belongs to the civil date it starts on; overnight shifts may end after the period.
  if (fields.date < period.startDate || fields.date > period.endDate) {
    throw new ShiftsRuleViolation(
      "SHIFT_OUTSIDE_PERIOD",
      "The shift must start on a day inside the roster period"
    );
  }
  const interval = deriveShiftInterval(fields, period.timezone);
  return {
    id,
    date: fields.date,
    startTime: fields.startTime,
    endTime: fields.endTime,
    startsAt: interval.startsAt,
    endsAt: interval.endsAt,
    label: fields.label,
    staffId: fields.staffId,
    note: fields.note,
  };
}

function withShifts(period: RosterPeriod, shifts: PlannedShift[], now: string): RosterPeriod {
  assertRosterEditable(period);
  if (shifts.length > SHIFTS_LIMITS.shiftsPerPeriod) {
    throw new ShiftsRuleViolation(
      "LIMIT_EXCEEDED",
      `A roster period holds at most ${SHIFTS_LIMITS.shiftsPerPeriod} shifts`
    );
  }
  return {
    ...period,
    shifts: sortShifts(shifts),
    version: period.version + 1,
    hasUnpublishedChanges: true,
    updatedAt: now,
  };
}

export function addShifts(
  period: RosterPeriod,
  shifts: readonly PlannedShift[],
  now: string
): RosterPeriod {
  return withShifts(period, [...period.shifts, ...shifts], now);
}

export function findShift(period: RosterPeriod, shiftId: string): PlannedShift {
  const shift = period.shifts.find((candidate) => candidate.id === shiftId);
  if (!shift) {
    throw new ShiftsRuleViolation("SHIFT_NOT_FOUND", "Shift not found");
  }
  return shift;
}

export function replaceShift(
  period: RosterPeriod,
  shiftId: string,
  fields: PlannedShiftFields,
  now: string
): { period: RosterPeriod; previous: PlannedShift; shift: PlannedShift } {
  assertRosterEditable(period);
  const previous = findShift(period, shiftId);
  const shift = planShift(period, fields, shiftId);
  return {
    period: withShifts(
      period,
      period.shifts.map((candidate) => (candidate.id === shiftId ? shift : candidate)),
      now
    ),
    previous,
    shift,
  };
}

export function removeShift(
  period: RosterPeriod,
  shiftId: string,
  now: string
): { period: RosterPeriod; removed: PlannedShift } {
  assertRosterEditable(period);
  const removed = findShift(period, shiftId);
  return {
    period: withShifts(
      period,
      period.shifts.filter((candidate) => candidate.id !== shiftId),
      now
    ),
    removed,
  };
}

export function renameRosterPeriod(period: RosterPeriod, name: string, now: string): RosterPeriod {
  assertRosterEditable(period);
  // The name is not part of a publication snapshot, so it never creates unpublished changes.
  return { ...period, name, version: period.version + 1, updatedAt: now };
}

export function archiveRosterPeriod(period: RosterPeriod, now: string): RosterPeriod {
  assertRosterEditable(period);
  return {
    ...period,
    status: "ARCHIVED",
    version: period.version + 1,
    updatedAt: now,
    archivedAt: now,
  };
}

/**
 * Publishes the working draft as the next immutable version. The draft version advances too,
 * so editors holding the pre-publication version must reload.
 */
export function publishRosterPeriod(
  period: RosterPeriod,
  context: { now: string; userId: string }
): { period: RosterPeriod; publication: RosterPublication } {
  assertRosterEditable(period);
  if (period.publishedVersion !== null && !period.hasUnpublishedChanges) {
    throw new ShiftsRuleViolation("NOTHING_TO_PUBLISH", "The roster has no unpublished changes");
  }
  const version = (period.publishedVersion ?? 0) + 1;
  if (version > SHIFTS_LIMITS.publicationsPerPeriod) {
    throw new ShiftsRuleViolation(
      "LIMIT_EXCEEDED",
      `A roster period keeps at most ${SHIFTS_LIMITS.publicationsPerPeriod} publications`
    );
  }
  const publication: RosterPublication = {
    periodId: period.id,
    version,
    publishedAt: context.now,
    publishedByUserId: context.userId,
    sourceDraftVersion: period.version,
    timezone: period.timezone,
    startDate: period.startDate,
    endDate: period.endDate,
    shifts: sortShifts(period.shifts),
  };
  return {
    publication,
    period: {
      ...period,
      status: "PUBLISHED",
      version: period.version + 1,
      publishedVersion: version,
      publishedAt: context.now,
      hasUnpublishedChanges: false,
      updatedAt: context.now,
    },
  };
}

/** Distinct staff references in the given shifts (open shifts excluded). */
export function assignedStaffIds(shifts: readonly PlannedShift[]): string[] {
  return [...new Set(shifts.flatMap((shift) => (shift.staffId ? [shift.staffId] : [])))].sort();
}
