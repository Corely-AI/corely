import { Module } from "@nestjs/common";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { BookingModule } from "../booking";
import { IdentityModule } from "../identity";
import { TasksModule } from "../tasks/tasks.module";
import { InitiativeTasksController } from "./adapters/http/initiative-tasks.controller";
import { InitiativeTasksUseCase } from "./application/initiative-tasks.usecase";
import { MILESTONE_TASKS } from "./application/ports/milestone-tasks.port";
import { MilestoneTasksAdapter } from "./infrastructure/milestone-tasks.adapter";
import { InitiativesModule } from "./initiatives.module";

/**
 * Milestone work through Tasks. Separate from `InitiativesModule`, because Tasks itself imports
 * that module to check links back to milestones.
 */
@Module({
  imports: [KernelModule, IdentityModule, BookingModule, InitiativesModule, TasksModule],
  controllers: [InitiativeTasksController],
  providers: [
    MilestoneTasksAdapter,
    { provide: MILESTONE_TASKS, useExisting: MilestoneTasksAdapter },
    InitiativeTasksUseCase,
  ],
  exports: [InitiativeTasksUseCase],
})
export class InitiativesWorkModule {}
