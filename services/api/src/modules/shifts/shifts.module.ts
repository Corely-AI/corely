import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import {
  StaffOperationsLookup,
  StaffRosterLinks,
  StaffShiftAvailabilityLookup,
} from "../people/public";
import { StaffBookingAdapter } from "../booking/public";
import { PlatformModule } from "../platform/platform.module";
import { RosterPeriodsController } from "./adapters/http/roster-periods.controller";
import { RosterPublicationsController } from "./adapters/http/roster-publications.controller";
import { ShiftTemplatesController } from "./adapters/http/shift-templates.controller";
import { ShiftsStaffController } from "./adapters/http/shifts-staff.controller";
import { PlannedShiftsUseCase } from "./application/planned-shifts.usecase";
import { SHIFTS_REPOSITORY } from "./application/ports/shifts-repository.port";
import { SHIFTS_STAFF_DIRECTORY } from "./application/ports/shifts-staff.port";
import { RosterPeriodsUseCase } from "./application/roster-periods.usecase";
import { RosterPublicationsUseCase } from "./application/roster-publications.usecase";
import { ShiftTemplatesUseCase } from "./application/shift-templates.usecase";
import { ShiftsAccessService } from "./application/shifts-access.service";
import { ShiftsCommandRunner } from "./application/shifts-command-runner";
import { ShiftsStaffService } from "./application/shifts-staff.service";
import { ExtShiftsRepositoryAdapter } from "./infrastructure/ext-shifts-repository.adapter";
// SHIFT-03: publication changes, notifications, booking policy and staff self-service.
import { MyShiftsController } from "./adapters/http/my-shifts.controller";
import { RosterBookingController } from "./adapters/http/roster-booking.controller";
import { ShiftsSettingsController } from "./adapters/http/shifts-settings.controller";
import { MyShiftsUseCase } from "./application/my-shifts.usecase";
import { RosterBookingExceptionsUseCase } from "./application/roster-booking-exceptions.usecase";
import { RosterPublishPreviewUseCase } from "./application/roster-publish-preview.usecase";
import { ShiftsPublicationNotifier } from "./application/shifts-publication-notifier.service";
import { ShiftsPublishedSchedule } from "./application/shifts-published-schedule.service";
import { ShiftsSettingsUseCase } from "./application/shifts-settings.usecase";
import { SHIFTS_BOOKING_COMMITMENTS } from "./application/ports/shifts-booking.port";
import { SHIFTS_ACCOUNT_STAFF, SHIFTS_STAFF_LINKS } from "./application/ports/shifts-people.port";
import { SHIFTS_SETTINGS_REPOSITORY } from "./application/ports/shifts-settings.port";
import { ExtShiftsSettingsAdapter } from "./infrastructure/ext-shifts-settings.adapter";
import { RosterCoverageController } from "./adapters/http/roster-coverage.controller";
import { CoverageSettingsUseCase } from "./application/coverage-settings.usecase";
import { SHIFTS_STAFF_AVAILABILITY } from "./application/ports/shifts-staff-availability.port";
import { RosterCoverageUseCase } from "./application/roster-coverage.usecase";
import { ShiftAssignmentsUseCase } from "./application/shift-assignments.usecase";
import { ShiftConflictService } from "./application/shift-conflict.service";
// SHIFT-04: open-shift claims and swaps reviewed through Requests.
import { MyShiftRequestsController } from "./adapters/http/my-shift-requests.controller";
import { MyShiftRequestsUseCase } from "./application/my-shift-requests.usecase";
import { ShiftChangeRequestsService } from "./application/shift-change-requests.service";

/**
 * Corely Shifts domain module. Stores roster records in ext.kv and references People staff by id;
 * it owns no bookings, worked time or POS register sessions.
 */
@Module({
  imports: [KernelModule, DataModule, IdentityModule, PlatformModule, PeopleModule],
  controllers: [
    RosterPeriodsController,
    RosterPublicationsController,
    ShiftTemplatesController,
    ShiftsStaffController,
    ShiftsSettingsController,
    MyShiftsController,
    RosterBookingController,
    RosterCoverageController,
    MyShiftRequestsController,
  ],
  providers: [
    ExtShiftsRepositoryAdapter,
    { provide: SHIFTS_REPOSITORY, useExisting: ExtShiftsRepositoryAdapter },
    { provide: SHIFTS_STAFF_DIRECTORY, useExisting: StaffOperationsLookup },
    ShiftsAccessService,
    ShiftsCommandRunner,
    ShiftsStaffService,
    RosterPeriodsUseCase,
    PlannedShiftsUseCase,
    RosterPublicationsUseCase,
    ShiftTemplatesUseCase,
    ExtShiftsSettingsAdapter,
    { provide: SHIFTS_SETTINGS_REPOSITORY, useExisting: ExtShiftsSettingsAdapter },
    { provide: SHIFTS_STAFF_LINKS, useExisting: StaffRosterLinks },
    { provide: SHIFTS_ACCOUNT_STAFF, useExisting: StaffOperationsLookup },
    // Booking's public read-only commitments adapter (Prisma only; no BookingModule import).
    StaffBookingAdapter,
    { provide: SHIFTS_BOOKING_COMMITMENTS, useExisting: StaffBookingAdapter },
    ShiftsSettingsUseCase,
    ShiftsPublishedSchedule,
    ShiftsPublicationNotifier,
    RosterPublishPreviewUseCase,
    RosterBookingExceptionsUseCase,
    MyShiftsUseCase,
    { provide: SHIFTS_STAFF_AVAILABILITY, useExisting: StaffShiftAvailabilityLookup },
    ShiftConflictService,
    RosterCoverageUseCase,
    CoverageSettingsUseCase,
    ShiftAssignmentsUseCase,
    MyShiftRequestsUseCase,
    ShiftChangeRequestsService,
  ],
  exports: [
    SHIFTS_REPOSITORY,
    ShiftsAccessService,
    ShiftsCommandRunner,
    ShiftsStaffService,
    RosterPeriodsUseCase,
    PlannedShiftsUseCase,
    RosterPublicationsUseCase,
    ShiftTemplatesUseCase,
    ShiftsPublishedSchedule,
    ShiftsPublicationNotifier,
    ShiftConflictService,
    RosterCoverageUseCase,
    ShiftChangeRequestsService,
  ],
})
export class ShiftsModule {}
