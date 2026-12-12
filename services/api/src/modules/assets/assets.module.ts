import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform/platform.module";
import { EquipmentController } from "./adapters/http/equipment.controller";
import { AssetsAccessService } from "./application/assets-access.service";
import { AssetsCommandRunner } from "./application/assets-command-runner";
import { EquipmentUseCase } from "./application/equipment.usecase";
import { ASSETS_REPOSITORY } from "./application/ports/assets-repository.port";
import { ExtAssetsRepositoryAdapter } from "./infrastructure/ext-assets-repository.adapter";

/**
 * Corely Assets domain module. Stores equipment records in ext.kv and keeps their files through
 * Documents; it owns no stock quantities, bookable resources or financial values.
 */
@Module({
  imports: [KernelModule, DataModule, IdentityModule, PlatformModule, DocumentsModule],
  controllers: [EquipmentController],
  providers: [
    ExtAssetsRepositoryAdapter,
    { provide: ASSETS_REPOSITORY, useExisting: ExtAssetsRepositoryAdapter },
    AssetsAccessService,
    AssetsCommandRunner,
    EquipmentUseCase,
  ],
  exports: [ASSETS_REPOSITORY, AssetsAccessService, AssetsCommandRunner, EquipmentUseCase],
})
export class AssetsModule {}
