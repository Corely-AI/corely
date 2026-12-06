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
// SHIFT-03: published-schedule read model (Booking), publication notifications (background),
// settings and the in-transaction publish entry point (SHIFT-04 claims/swaps).
export { ShiftsPublishedSchedule } from "../application/shifts-published-schedule.service";
export {
  ShiftsPublicationNotifier,
  publicationNotificationKey,
  type ShiftsNotificationSink,
  type ShiftsPublicationDelivery,
} from "../application/shifts-publication-notifier.service";
export { RosterPublicationsUseCase } from "../application/roster-publications.usecase";
export {
  DEFAULT_SHIFTS_SETTINGS,
  currentShiftsSettings,
} from "../application/shifts-settings.usecase";
export {
  SHIFTS_SETTINGS_REPOSITORY,
  type ShiftsSettingsRepositoryPort,
} from "../application/ports/shifts-settings.port";
export {
  affectedStaffIds,
  ownShiftChanges,
  planPublicationDelivery,
  shiftChanges,
  summarizeRosterChanges,
} from "../domain/publication-diff";
export { coversInterval, mergeWindows, type ScheduleWindow } from "../domain/published-windows";
