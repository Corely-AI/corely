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
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    DocumentsModule,
  ],
  controllers: [HiringController],
  providers: [HiringUseCase, { provide: HiringStore, useClass: ExtHiringStore }],
})
export class HiringModule {}
