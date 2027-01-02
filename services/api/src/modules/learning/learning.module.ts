import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform/platform.module";
import { TrainingPathsController } from "./adapters/http/training-paths.controller";
import { AssignmentVisibility } from "./application/assignment-visibility";
import { LearningAccessService } from "./application/learning-access.service";
import { LearningCommandRunner } from "./application/learning-command-runner";
import { LearningDirectory } from "./application/learning-directory";
import { LEARNING_REPOSITORY } from "./application/ports/learning-repository.port";
import { TrainingPathsUseCase } from "./application/training-paths.usecase";
import { TrainingSourceAccess } from "./application/training-source-access";
import { TrainingStepViews } from "./application/training-step-views";
import { ExtLearningRepositoryAdapter } from "./infrastructure/ext-learning-repository.adapter";

/**
 * Corely Learning domain module. Stores training paths and assignments in ext.kv and refers to
 * Knowledge procedures and People staff by id; it owns no course content, grades or
 * certificates. Commands on assignments live in `LearningAssignmentsModule`.
 */
@Module({
  imports: [
    KernelModule,
    DataModule,
    IdentityModule,
    PlatformModule,
    KnowledgeModule,
    PeopleModule,
  ],
  controllers: [TrainingPathsController],
  providers: [
    ExtLearningRepositoryAdapter,
    { provide: LEARNING_REPOSITORY, useExisting: ExtLearningRepositoryAdapter },
    LearningAccessService,
    LearningCommandRunner,
    LearningDirectory,
    TrainingStepViews,
    AssignmentVisibility,
    TrainingSourceAccess,
    TrainingPathsUseCase,
  ],
  exports: [
    LEARNING_REPOSITORY,
    LearningAccessService,
    LearningCommandRunner,
    LearningDirectory,
    TrainingStepViews,
    AssignmentVisibility,
    TrainingSourceAccess,
    TrainingPathsUseCase,
  ],
})
export class LearningModule {}
