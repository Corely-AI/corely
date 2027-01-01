import { Module } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { DataModule, OutboxRepository } from "@corely/data";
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
import { AccountingApplication, AccountingModule } from "../accounting";
import { DocumentsModule } from "../documents";
import { VENDOR_BILL_DOCUMENTS, type VendorBillDocumentsPort } from "../documents/public";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { TenantEntitlementService } from "../platform/public";
import { WorkspacesModule } from "../workspaces";
import { WORKSPACE_REPOSITORY_PORT, type WorkspaceRepositoryPort } from "../workspaces/public";
import { ManageSupplierInvoiceRequestController } from "./adapters/http/supplier-invoice-request.controller";
import { PublicSupplierInvoiceRequestController } from "./adapters/http/public-supplier-invoice-request.controller";
import {
  COMPOSED_SUPPLIER_INVOICE_REQUESTED,
  SupplierInvoiceRequests,
} from "./application/supplier-invoice-requests";
import { resolveVietnameseSupplierLedger } from "./application/vietnamese-supplier-ledger-scope";
import { PrismaSupplierInvoiceRequestRepository } from "./infrastructure/adapters/prisma-supplier-invoice-request.repository";
import { PrismaSupplierQueryAdapter } from "./infrastructure/adapters/prisma-supplier-query.adapter";
import { PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";

@Module({
  imports: [
    DataModule,
    KernelModule,
    AccountingModule,
    DocumentsModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
  ],
  controllers: [ManageSupplierInvoiceRequestController, PublicSupplierInvoiceRequestController],
  providers: [
    PrismaSupplierInvoiceRequestRepository,
    PrismaSupplierQueryAdapter,
    PrismaVendorBillRepository,
    {
      provide: SupplierInvoiceRequests,
      useFactory: (
        requests: PrismaSupplierInvoiceRequestRepository,
        suppliers: PrismaSupplierQueryAdapter,
        bills: PrismaVendorBillRepository,
        documents: VendorBillDocumentsPort,
        workspaces: WorkspaceRepositoryPort,
        accounting: AccountingApplication,
        entitlements: TenantEntitlementService,
        unitOfWork: UnitOfWorkPort,
        outbox: OutboxPort,
        outboxRepository: OutboxRepository,
        audit: AuditPort,
        clock: ClockPort,
        env: EnvService
      ) =>
        new SupplierInvoiceRequests({
          requests,
          suppliers,
          createBill: (bill, tx, details, exceptions) =>
            bills.createSupplierInvoiceDraft(bill, tx, details, exceptions),
          latestSubmission: (scope) => bills.findLatestSupplierInvoiceSubmission(scope),
          documents,
          wholeDongForVnd: async (scope, tx) =>
            Boolean(
              await resolveVietnameseSupplierLedger(
                scope,
                { workspaces, accounting, entitlements },
                false,
                tx
              )
            ),
          workspaceName: async ({ tenantId, workspaceId }) => {
            const workspace = await workspaces.getWorkspaceByIdWithLegalEntity(
              tenantId,
              workspaceId
            );
            return workspace && !workspace.deletedAt
              ? (workspace.legalEntity?.legalName ?? workspace.name)
              : null;
          },
          unitOfWork,
          outbox,
          composedDeliveryFailed: ({ tenantId, deliveryId }, tx) =>
            outboxRepository.hasFailedEvent(
              {
                tenantId,
                eventType: COMPOSED_SUPPLIER_INVOICE_REQUESTED,
                correlationId: deliveryId,
              },
              tx
            ),
          audit,
          clock,
          signingSecret: env.JWT_SECRET,
          backofficeUrl:
            env.WEB_BASE_URL ??
            (env.NODE_ENV === "production" ? undefined : `http://localhost:${env.WEB_PORT}`),
        }),
      inject: [
        PrismaSupplierInvoiceRequestRepository,
        PrismaSupplierQueryAdapter,
        PrismaVendorBillRepository,
        VENDOR_BILL_DOCUMENTS,
        WORKSPACE_REPOSITORY_PORT,
        AccountingApplication,
        TenantEntitlementService,
        UNIT_OF_WORK,
        OUTBOX_PORT,
        OutboxRepository,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        EnvService,
      ],
    },
  ],
  exports: [SupplierInvoiceRequests],
})
export class SupplierInvoiceRequestModule {}
