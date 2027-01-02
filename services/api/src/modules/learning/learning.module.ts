import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { PlatformModule } from "../platform/platform.module";
import { TrainingPathsController } from "./adapters/http/training-paths.controller";
import { LearningAccessService } from "./application/learning-access.service";
import { LearningCommandRunner } from "./application/learning-command-runner";
import { LEARNING_REPOSITORY } from "./application/ports/learning-repository.port";
import { TrainingPathsUseCase } from "./application/training-paths.usecase";
import { ExtLearningRepositoryAdapter } from "./infrastructure/ext-learning-repository.adapter";

/**
 * Corely Learning domain module. Stores training paths in ext.kv and refers to Knowledge
 * procedures by id; it owns no course content, grades or certificates.
 */
@Module({
  imports: [KernelModule, DataModule, IdentityModule, PlatformModule, KnowledgeModule],
  controllers: [TrainingPathsController],
  providers: [
    ExtLearningRepositoryAdapter,
    { provide: LEARNING_REPOSITORY, useExisting: ExtLearningRepositoryAdapter },
    LearningAccessService,
    LearningCommandRunner,
    TrainingPathsUseCase,
  ],
  exports: [
    LEARNING_REPOSITORY,
    LearningAccessService,
    LearningCommandRunner,
    TrainingPathsUseCase,
  ],
})
export class LearningModule {}
