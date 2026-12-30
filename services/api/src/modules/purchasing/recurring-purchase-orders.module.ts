import { ForbiddenException, Module, NotFoundException } from "@nestjs/common";
import { DataModule } from "@corely/data";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { IdentityModule } from "../identity";
import { GetWorkspacePermissionsUseCase } from "../identity/public";
import { PlatformModule, WorkspaceExperienceResolverService } from "../platform";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import { RecurringPurchaseOrdersController } from "./adapters/http/recurring-purchase-orders.controller";
import { RecurringPurchaseOrders } from "./application/recurring-purchase-orders";
import { SupplierInvoiceRequests } from "./application/supplier-invoice-requests";
import { PrismaPurchaseOrderRepository } from "./infrastructure/adapters/prisma-purchase-order-repository.adapter";
import { PrismaSupplierQueryAdapter } from "./infrastructure/adapters/prisma-supplier-query.adapter";
import { RecurringPurchaseOrderStoreAdapter } from "./infrastructure/adapters/recurring-purchase-order-store.adapter";
import { SupplierInvoiceRequestModule } from "./supplier-invoice-request.module";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    SupplierInvoiceRequestModule,
  ],
  controllers: [RecurringPurchaseOrdersController],
  providers: [
    RecurringPurchaseOrderStoreAdapter,
    PrismaPurchaseOrderRepository,
    PrismaSupplierQueryAdapter,
    {
      provide: RecurringPurchaseOrders,
      useFactory: (
        store: RecurringPurchaseOrderStoreAdapter,
        orders: PrismaPurchaseOrderRepository,
        suppliers: PrismaSupplierQueryAdapter,
        requests: SupplierInvoiceRequests,
        permissions: GetWorkspacePermissionsUseCase,
        experience: WorkspaceExperienceResolverService,
        clock: ClockPort,
        unitOfWork: UnitOfWorkPort,
        outbox: OutboxPort,
        audit: AuditPort
      ) =>
        new RecurringPurchaseOrders({
          store,
          orders,
          suppliers,
          requests,
          clock,
          unitOfWork,
          outbox,
          audit,
          canRun: async (actor, tx) => {
            try {
              const { permissions: effective } = await permissions.execute(actor, tx);
              const feature = await experience.resolve({ ...actor, surfaceId: "app" });
              return (
                !effective.denied.includes("purchasing.write") &&
                (effective.allowAll || effective.allowed.includes("purchasing.write")) &&
                feature.capabilities["purchasing.purchaseOrders"] &&
                feature.entitlement.isAppEnabled("purchasing")
              );
            } catch (error) {
              if (error instanceof ForbiddenException || error instanceof NotFoundException) {
                return false;
              }
              throw error;
            }
          },
        }),
      inject: [
        RecurringPurchaseOrderStoreAdapter,
        PrismaPurchaseOrderRepository,
        PrismaSupplierQueryAdapter,
        SupplierInvoiceRequests,
        GetWorkspacePermissionsUseCase,
        WorkspaceExperienceResolverService,
        CLOCK_PORT_TOKEN,
        UNIT_OF_WORK,
        OUTBOX_PORT,
        AUDIT_PORT,
      ],
    },
  ],
  exports: [RecurringPurchaseOrders],
})
export class RecurringPurchaseOrdersModule {}
