import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { VendorBillLinkAccess } from "../purchasing/public";
import { VendorBillLinkModule } from "../purchasing/vendor-bill-link.module";
import { TasksModule } from "../tasks/tasks.module";
import { EquipmentFollowUpController } from "./adapters/http/follow-up.controller";
import { EquipmentFollowUpUseCase } from "./application/follow-up.usecase";
import { FOLLOW_UP_REPOSITORY } from "./application/ports/follow-up-repository.port";
import { FOLLOW_UP_TASKS } from "./application/ports/follow-up-tasks.port";
import { VENDOR_BILL_LINKS } from "./application/ports/vendor-bill-links.port";
import { PurchaseReferenceUseCase } from "./application/purchase-reference.usecase";
import { AssetsModule } from "./assets.module";
import { ExtFollowUpRepositoryAdapter } from "./infrastructure/ext-follow-up-repository.adapter";
import { FollowUpTasksAdapter } from "./infrastructure/follow-up-tasks.adapter";

/**
 * Follow-up on equipment through Tasks and Purchasing. Separate from `AssetsModule`, because
 * Tasks itself imports that module to check links to equipment.
 */
@Module({
  imports: [
    KernelModule,
    DataModule,
    IdentityModule,
    PeopleModule,
    AssetsModule,
    TasksModule,
    VendorBillLinkModule,
  ],
  controllers: [EquipmentFollowUpController],
  providers: [
    ExtFollowUpRepositoryAdapter,
    { provide: FOLLOW_UP_REPOSITORY, useExisting: ExtFollowUpRepositoryAdapter },
    FollowUpTasksAdapter,
    { provide: FOLLOW_UP_TASKS, useExisting: FollowUpTasksAdapter },
    { provide: VENDOR_BILL_LINKS, useExisting: VendorBillLinkAccess },
    EquipmentFollowUpUseCase,
    PurchaseReferenceUseCase,
  ],
  exports: [AssetsModule, EquipmentFollowUpUseCase],
})
export class AssetsFollowUpModule {}
