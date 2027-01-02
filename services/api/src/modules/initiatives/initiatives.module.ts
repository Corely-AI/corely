import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform/platform.module";
import { InitiativesController } from "./adapters/http/initiatives.controller";
import { MilestonesController } from "./adapters/http/milestones.controller";
import { InitiativesAccessService } from "./application/initiatives-access.service";
import { InitiativesCommandRunner } from "./application/initiatives-command-runner";
import { InitiativesUseCase } from "./application/initiatives.usecase";
import { MilestoneSourceAccess } from "./application/milestone-source-access";
import { MilestonesUseCase } from "./application/milestones.usecase";
import { INITIATIVES_REPOSITORY } from "./application/ports/initiatives-repository.port";
import { ExtInitiativesRepositoryAdapter } from "./infrastructure/ext-initiatives-repository.adapter";

/**
 * Initiative register (catalog app #06, "Corely Projects"). Owns initiatives in ext.kv; staff
 * profiles stay in People and the Portfolio showcase projects are unrelated.
 */
@Module({
  imports: [KernelModule, DataModule, IdentityModule, PeopleModule, PlatformModule],
  controllers: [InitiativesController, MilestonesController],
  providers: [
    ExtInitiativesRepositoryAdapter,
    { provide: INITIATIVES_REPOSITORY, useExisting: ExtInitiativesRepositoryAdapter },
    InitiativesAccessService,
    InitiativesCommandRunner,
    InitiativesUseCase,
    MilestonesUseCase,
    MilestoneSourceAccess,
  ],
  exports: [
    INITIATIVES_REPOSITORY,
    InitiativesAccessService,
    InitiativesCommandRunner,
    InitiativesUseCase,
    MilestoneSourceAccess,
  ],
})
export class InitiativesModule {}
