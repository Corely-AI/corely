import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { TasksModule } from "../tasks/tasks.module";
import { TrainingAssignmentsController } from "./adapters/http/training-assignments.controller";
import { TrainingOverviewController } from "./adapters/http/training-overview.controller";
import { AssignmentViews } from "./application/assignment-views";
import { TRAINING_FOLLOW_UP_TASKS } from "./application/ports/follow-up-tasks.port";
import { TrainingAssignmentsUseCase } from "./application/training-assignments.usecase";
import { TrainingFollowUps } from "./application/training-follow-ups";
import { TrainingOverviewUseCase } from "./application/training-overview.usecase";
import { TrainingFollowUpTasksAdapter } from "./infrastructure/follow-up-tasks.adapter";
import { LearningModule } from "./learning.module";

/**
 * Assigned training, completion records, the overview and the follow-up through Tasks. Separate from
 * `LearningModule`, because Tasks itself imports that module to check links to training records.
 */
@Module({
  imports: [KernelModule, DataModule, IdentityModule, LearningModule, TasksModule],
  controllers: [TrainingAssignmentsController, TrainingOverviewController],
  providers: [
    TrainingFollowUpTasksAdapter,
    { provide: TRAINING_FOLLOW_UP_TASKS, useExisting: TrainingFollowUpTasksAdapter },
    AssignmentViews,
    TrainingFollowUps,
    TrainingAssignmentsUseCase,
    TrainingOverviewUseCase,
  ],
  exports: [LearningModule, TrainingFollowUps, TrainingAssignmentsUseCase, TrainingOverviewUseCase],
})
export class LearningAssignmentsModule {}
