import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform/platform.module";
import { OperationalRequestsModule } from "../requests/requests.module";
import { CustodyController } from "./adapters/http/custody.controller";
import { EquipmentController } from "./adapters/http/equipment.controller";
import { AssetsAccessService } from "./application/assets-access.service";
import { AssetsCommandRunner } from "./application/assets-command-runner";
import { CustodyUseCase } from "./application/custody.usecase";
import { EquipmentSourceAccess } from "./application/equipment-source-access";
import { EquipmentUseCase } from "./application/equipment.usecase";
import { ASSETS_REPOSITORY } from "./application/ports/assets-repository.port";
import { EQUIPMENT_REQUEST_LINKS } from "./application/ports/equipment-request-links.port";
import { EquipmentRequestLinksAdapter } from "./infrastructure/equipment-request-links.adapter";
import { ExtAssetsRepositoryAdapter } from "./infrastructure/ext-assets-repository.adapter";

/**
 * Corely Assets domain module. Stores equipment records in ext.kv and keeps their files through
 * Documents; it owns no stock quantities, bookable resources or financial values.
 */
@Module({
  imports: [
    KernelModule,
    DataModule,
    IdentityModule,
    PlatformModule,
    DocumentsModule,
    PeopleModule,
    OperationalRequestsModule,
  ],
  controllers: [CustodyController, EquipmentController],
  providers: [
    ExtAssetsRepositoryAdapter,
    { provide: ASSETS_REPOSITORY, useExisting: ExtAssetsRepositoryAdapter },
    AssetsAccessService,
    AssetsCommandRunner,
    EquipmentUseCase,
    EquipmentRequestLinksAdapter,
    { provide: EQUIPMENT_REQUEST_LINKS, useExisting: EquipmentRequestLinksAdapter },
    CustodyUseCase,
    EquipmentSourceAccess,
  ],
  exports: [
    ASSETS_REPOSITORY,
    AssetsAccessService,
    AssetsCommandRunner,
    EquipmentUseCase,
    CustodyUseCase,
    EquipmentSourceAccess,
  ],
})
export class AssetsModule {}
