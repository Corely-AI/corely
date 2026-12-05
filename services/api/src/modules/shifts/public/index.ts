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
