import { PeopleModule } from "../people/people.module";
import { HiringRetention } from "./application/hiring-retention";
import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform/platform.module";
import { DocumentsModule } from "../documents/documents.module";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import { HiringController } from "./adapters/http/hiring.controller";
import { HiringUseCase } from "./application/hiring.usecase";
import { HiringStore } from "./application/hiring-store";
import { ExtHiringStore } from "./infrastructure/ext-hiring-store";

@Module({
  imports: [
    DataModule,
    KernelModule,
    PeopleModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    DocumentsModule,
  ],
  controllers: [HiringController],
  exports: [HiringRetention],
  providers: [HiringRetention, HiringUseCase, { provide: HiringStore, useClass: ExtHiringStore }],
})
export class HiringModule {}
