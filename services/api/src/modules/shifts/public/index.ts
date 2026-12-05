// Public Shifts API for other modules (e.g. Booking/Requests in later tickets).
// Import from here; never from Shifts internals or its ext.kv rows.
export {
  ShiftsAccessService,
  RosterPermissionSets,
  grantsPermission,
  type ShiftsAuthorization,
} from "../application/shifts-access.service";
export {
  ShiftsCommandRunner,
  mapRuleViolations,
  staleVersion,
  toHttpError,
  type ShiftsCommand,
} from "../application/shifts-command-runner";
export { ShiftsStaffService } from "../application/shifts-staff.service";
export {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsScope,
  type ShiftsReplay,
  type ShiftsResultReference,
} from "../application/ports/shifts-repository.port";
export {
  SHIFTS_STAFF_DIRECTORY,
  type ShiftsStaffDirectoryPort,
  type ShiftsStaffFact,
} from "../application/ports/shifts-staff.port";
export {
  addCivilDays,
  civilDayCount,
  civilParts,
  civilWeekday,
  deriveShiftInterval,
  eachCivilDate,
  intervalsOverlap,
  zonedInstant,
  type CivilShiftInterval,
  type DerivedShiftInterval,
} from "../domain/shift-interval";
export { ShiftsRuleViolation, type ShiftsRuleCode } from "../domain/shifts-rule-violation";
export { shiftsAppManifest } from "../shifts.manifest";
// SHIFT-02 coverage and conflict rules (reused by SHIFT-04 claim/swap rechecks).
export { ShiftConflictService } from "../application/shift-conflict.service";
export { RosterCoverageUseCase } from "../application/roster-coverage.usecase";
export {
  SHIFTS_STAFF_AVAILABILITY,
  type ShiftsStaffAvailabilityFact,
  type ShiftsStaffAvailabilityPort,
} from "../application/ports/shifts-staff-availability.port";
export {
  BLOCKING_SHIFT_CONFLICTS,
  assignmentDecision,
  evaluateShiftConflicts,
  hasBlockingConflict,
  isEligible,
  labelKey,
  type AssignmentDecision,
  type RosterShiftRef,
  type ShiftConflictInput,
  type StaffAvailabilityFacts,
} from "../domain/shift-conflicts";
export {
  evaluatePeriodConflicts,
  evaluateRosterCoverage,
  shiftMatchesRequirement,
} from "../domain/roster-coverage";
export { assignShift, unassignShift } from "../domain/shift-assignment";
