import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { StaffOperationsLookup, StaffShiftAvailabilityLookup } from "../people/public";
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
import { RosterCoverageController } from "./adapters/http/roster-coverage.controller";
import { CoverageSettingsUseCase } from "./application/coverage-settings.usecase";
import { SHIFTS_STAFF_AVAILABILITY } from "./application/ports/shifts-staff-availability.port";
import { RosterCoverageUseCase } from "./application/roster-coverage.usecase";
import { ShiftAssignmentsUseCase } from "./application/shift-assignments.usecase";
import { ShiftConflictService } from "./application/shift-conflict.service";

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
    RosterCoverageController,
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
    { provide: SHIFTS_STAFF_AVAILABILITY, useExisting: StaffShiftAvailabilityLookup },
    ShiftConflictService,
    RosterCoverageUseCase,
    CoverageSettingsUseCase,
    ShiftAssignmentsUseCase,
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
    ShiftConflictService,
    RosterCoverageUseCase,
  ],
})
export class ShiftsModule {}
