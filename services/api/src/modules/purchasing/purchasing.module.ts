import { SupplierTopUpController } from "./adapters/http/supplier-top-up.controller";
import { SupplierTopUps } from "./application/supplier-top-ups";
import { SupplierTopUpStoreAdapter } from "./infrastructure/adapters/supplier-top-up-store.adapter";
import { RecurringPurchaseOrdersModule } from "./recurring-purchase-orders.module";
import { Module } from "@nestjs/common";
import { DataModule, PrismaExtKvAdapter } from "@corely/data";
import { SpendSafetyModule, SpendSafetyService } from "../spend-safety/public";
import { PurchasingController } from "./adapters/http/purchasing.controller";
import { PurchasingApplication } from "./application/purchasing.application";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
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
import {
  IdempotencyStoragePort,
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
} from "../../shared/ports/idempotency-storage.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { AccountingModule } from "../accounting";
import { IdentityModule } from "../identity";
import { GetWorkspacePermissionsUseCase } from "../identity/public";
import { ApprovalPoliciesModule, ApprovalPolicyService } from "../approvals/public";
import { PlatformModule } from "../platform";
import { PrismaPurchaseOrderRepository } from "./infrastructure/adapters/prisma-purchase-order-repository.adapter";
import { PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PrismaBillPaymentRepository } from "./infrastructure/adapters/prisma-bill-payment-repository.adapter";
import { PrismaPurchasingSettingsRepository } from "./infrastructure/adapters/prisma-settings-repository.adapter";
import { PrismaPurchasingAccountMappingRepository } from "./infrastructure/adapters/prisma-account-mapping-repository.adapter";
import { PrismaSupplierQueryAdapter } from "./infrastructure/adapters/prisma-supplier-query.adapter";
import { PURCHASE_ORDER_REPO } from "./application/ports/purchase-order-repository.port";
import { VENDOR_BILL_REPO } from "./application/ports/vendor-bill-repository.port";
import { BILL_PAYMENT_REPO } from "./application/ports/bill-payment-repository.port";
import { PURCHASING_SETTINGS_REPO } from "./application/ports/settings-repository.port";
import { PURCHASING_ACCOUNT_MAPPING_REPO } from "./application/ports/account-mapping-repository.port";
import { SUPPLIER_QUERY_PORT } from "./application/ports/supplier-query.port";
import {
  PURCHASING_FINANCE_INBOX_READER,
  VENDOR_BILL_DOCUMENT_ROUTING,
  VENDOR_BILL_DOCUMENT_REVIEW,
  type PurchasingFinanceInboxReader,
} from "./public/finance-inbox-reader";
import { CreatePurchaseOrderUseCase } from "./application/use-cases/create-purchase-order.usecase";
import { UpdatePurchaseOrderUseCase } from "./application/use-cases/update-purchase-order.usecase";
import { ApprovePurchaseOrderUseCase } from "./application/use-cases/approve-purchase-order.usecase";
import { SendPurchaseOrderUseCase } from "./application/use-cases/send-purchase-order.usecase";
import { ReceivePurchaseOrderUseCase } from "./application/use-cases/receive-purchase-order.usecase";
import { ClosePurchaseOrderUseCase } from "./application/use-cases/close-purchase-order.usecase";
import { CancelPurchaseOrderUseCase } from "./application/use-cases/cancel-purchase-order.usecase";
import { GetPurchaseOrderUseCase } from "./application/use-cases/get-purchase-order.usecase";
import { ListPurchaseOrdersUseCase } from "./application/use-cases/list-purchase-orders.usecase";
import { GetPurchasingSettingsUseCase } from "./application/use-cases/get-purchasing-settings.usecase";
import { UpdatePurchasingSettingsUseCase } from "./application/use-cases/update-purchasing-settings.usecase";
import { ListAccountMappingsUseCase } from "./application/use-cases/list-account-mappings.usecase";
import { UpsertAccountMappingUseCase } from "./application/use-cases/upsert-account-mapping.usecase";
import { ListSuppliersUseCase } from "./application/use-cases/list-suppliers.usecase";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import { VendorBillVatReviewModule } from "./vendor-bill-vat-review.module";
import { VendorBillExportModule } from "./vendor-bill-export.module";
import { VendorBillExportService } from "./application/vendor-bill-export";
import { purchasingBillProviders } from "./purchasing-bill.providers";
import { VendorBillReviewController } from "./adapters/http/vendor-bill-review.controller";
import { VendorBillReviewService } from "./application/vendor-bill-review";
import { VendorBillReviewStoreAdapter } from "./infrastructure/adapters/vendor-bill-review-store.adapter";

import { DocumentsModule } from "../documents";
import { FINANCE_ORIGINALS, type FinanceOriginalsPort } from "../documents/public";
import { VendorBillDocumentRouting } from "./application/vendor-bill-document-routing";
import { VietnameseVendorBillPosting } from "./application/vietnamese-vendor-bill-posting";

@Module({
  imports: [
    DataModule,
    SpendSafetyModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    AccountingModule,
    WorkspacesModule,
    VendorBillVatReviewModule,
    ApprovalPoliciesModule,
    VendorBillExportModule,
    DocumentsModule,
    RecurringPurchaseOrdersModule,
  ],
  controllers: [PurchasingController, VendorBillReviewController, SupplierTopUpController],
  providers: [
    { provide: VENDOR_BILL_DOCUMENT_REVIEW, useExisting: VendorBillReviewService },
    {
      provide: VENDOR_BILL_DOCUMENT_ROUTING,
      useFactory: (
        bills: PrismaVendorBillRepository,
        suppliers: PrismaSupplierQueryAdapter,
        reviews: VendorBillReviewStoreAdapter,
        originals: FinanceOriginalsPort,
        audit: AuditPort,
        clock: ClockPort,
        kv: PrismaExtKvAdapter,
        vietnamesePosting: VietnameseVendorBillPosting
      ) =>
        new VendorBillDocumentRouting(
          bills,
          suppliers,
          reviews,
          originals,
          audit,
          clock,
          kv,
          vietnamesePosting
        ),
      inject: [
        PrismaVendorBillRepository,
        PrismaSupplierQueryAdapter,
        VendorBillReviewStoreAdapter,
        FINANCE_ORIGINALS,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        PrismaExtKvAdapter,
        VietnameseVendorBillPosting,
      ],
    },
    PrismaPurchaseOrderRepository,
    PrismaVendorBillRepository,
    PrismaBillPaymentRepository,
    PrismaPurchasingSettingsRepository,
    PrismaPurchasingAccountMappingRepository,
    PrismaSupplierQueryAdapter,
    VendorBillReviewStoreAdapter,
    SupplierTopUpStoreAdapter,
    {
      provide: SupplierTopUps,
      useFactory: (
        bills: PrismaVendorBillRepository,
        suppliers: PrismaSupplierQueryAdapter,
        store: SupplierTopUpStoreAdapter,
        unitOfWork: UnitOfWorkPort,
        audit: AuditPort,
        clock: ClockPort,
        outbox: OutboxPort
      ) => new SupplierTopUps({ bills, suppliers, store, unitOfWork, audit, clock, outbox }),
      inject: [
        PrismaVendorBillRepository,
        PrismaSupplierQueryAdapter,
        SupplierTopUpStoreAdapter,
        UNIT_OF_WORK,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        OUTBOX_PORT,
      ],
    },
    {
      provide: VendorBillReviewService,
      useFactory: (
        bills: PrismaVendorBillRepository,
        suppliers: PrismaSupplierQueryAdapter,
        store: VendorBillReviewStoreAdapter,
        policies: ApprovalPolicyService,
        permissions: GetWorkspacePermissionsUseCase,
        idempotency: IdempotencyStoragePort,
        unitOfWork: UnitOfWorkPort,
        audit: AuditPort,
        outbox: OutboxPort,
        clock: ClockPort,
        documents: VendorBillDocumentRouting,
        safety: SpendSafetyService,
        topUps: SupplierTopUps
      ) =>
        new VendorBillReviewService({
          bills,
          suppliers,
          store,
          policies,
          permissions,
          idempotency,
          unitOfWork,
          audit,
          outbox,
          clock,
          assertRoutingResolved: (scope, id, tx) => documents.assertResolved(scope, id, tx),
          safety,
          topUps,
        }),
      inject: [
        PrismaVendorBillRepository,
        PrismaSupplierQueryAdapter,
        VendorBillReviewStoreAdapter,
        ApprovalPolicyService,
        GetWorkspacePermissionsUseCase,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        UNIT_OF_WORK,
        AUDIT_PORT,
        OUTBOX_PORT,
        CLOCK_PORT_TOKEN,
        VENDOR_BILL_DOCUMENT_ROUTING,
        SpendSafetyService,
        SupplierTopUps,
      ],
    },
    { provide: PURCHASE_ORDER_REPO, useExisting: PrismaPurchaseOrderRepository },
    { provide: VENDOR_BILL_REPO, useExisting: PrismaVendorBillRepository },
    { provide: BILL_PAYMENT_REPO, useExisting: PrismaBillPaymentRepository },
    { provide: PURCHASING_SETTINGS_REPO, useExisting: PrismaPurchasingSettingsRepository },
    {
      provide: PURCHASING_ACCOUNT_MAPPING_REPO,
      useExisting: PrismaPurchasingAccountMappingRepository,
    },
    { provide: SUPPLIER_QUERY_PORT, useExisting: PrismaSupplierQueryAdapter },
    {
      provide: PURCHASING_FINANCE_INBOX_READER,
      useFactory: (
        bills: PrismaVendorBillRepository,
        suppliers: PrismaSupplierQueryAdapter,
        exports: VendorBillExportService,
        reviews: VendorBillReviewStoreAdapter
      ): PurchasingFinanceInboxReader => ({
        async listFinanceInboxBills(tenantId, workspaceId, today, page, canReadFiling) {
          const rows = await bills.listFinanceInboxBills(tenantId, workspaceId, today, page);
          const supplierIds = new Set(
            rows.flatMap(({ supplierPartyId }) => (supplierPartyId ? [supplierPartyId] : []))
          );
          const scope = { tenantId, workspaceId };
          const [names, histories] = await Promise.all([
            suppliers.getSupplierNames(tenantId, [...supplierIds]),
            reviews.histories(
              scope,
              rows.flatMap(({ record }) => (record ? [record.id] : []))
            ),
          ]);
          return Promise.all(
            rows.map(
              async ({
                supplierPartyId,
                exportableRevision,
                reviewRevision,
                position,
                item,
                record,
              }) => {
                const counterparty = supplierPartyId ? (names.get(supplierPartyId) ?? null) : null;
                const id = item?.id ?? record?.id;
                const filingStatus =
                  canReadFiling && exportableRevision && id
                    ? await exports.filingState(scope, id, exportableRevision)
                    : null;
                if (!record) {
                  return { position, item: item && { ...item, counterparty, filingStatus } };
                }
                const history = histories.get(record.id) ?? [];
                const latest = history.at(-1);
                const lastSubmission = history.filter(({ action }) => action === "SUBMIT").at(-1);
                const draft = record.register.ownerStatus === "DRAFT";
                const isPending =
                  draft && latest?.action === "SUBMIT" && latest.billRevision === reviewRevision;
                const needsCorrection =
                  draft && (latest?.action === "RETURN" || latest?.action === "REJECT");
                return {
                  position,
                  item: null,
                  record: {
                    ...record,
                    counterparty,
                    filingStatus,
                    reviewStatus: isPending
                      ? ("PENDING" as const)
                      : needsCorrection
                        ? ("CORRECTION_REQUIRED" as const)
                        : record.reviewStatus,
                    nextAction: isPending
                      ? ("REVIEW" as const)
                      : needsCorrection
                        ? ("CORRECT" as const)
                        : record.nextAction,
                    register: {
                      ...record.register,
                      submittedBy: lastSubmission?.userId ?? record.register.submittedBy,
                      reviewSubmittedAt: lastSubmission?.at,
                      assignedReviewer:
                        latest?.action === "WITHDRAW"
                          ? null
                          : (lastSubmission?.reviewerUserId ?? null),
                      paymentReference: canReadFiling ? record.register.paymentReference : null,
                    },
                  },
                };
              }
            )
          );
        },
      }),
      inject: [
        PrismaVendorBillRepository,
        SUPPLIER_QUERY_PORT,
        VendorBillExportService,
        VendorBillReviewStoreAdapter,
      ],
    },
    {
      provide: CreatePurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new CreatePurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: UpdatePurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new UpdatePurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: ApprovePurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new ApprovePurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: SendPurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new SendPurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: ReceivePurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new ReceivePurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: ClosePurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new ClosePurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: CancelPurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new CancelPurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: GetPurchaseOrderUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new GetPurchaseOrderUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: ListPurchaseOrdersUseCase,
      useFactory: (
        repo: PrismaPurchaseOrderRepository,
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any,
        supplierQuery: PrismaSupplierQueryAdapter,
        audit: AuditPort
      ) =>
        new ListPurchaseOrdersUseCase({
          logger: new NestLoggerAdapter(),
          repo,
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
          supplierQuery,
          audit,
        }),
      inject: [
        PURCHASE_ORDER_REPO,
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        SUPPLIER_QUERY_PORT,
        AUDIT_PORT,
      ],
    },
    {
      provide: GetPurchasingSettingsUseCase,
      useFactory: (
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any
      ) =>
        new GetPurchasingSettingsUseCase({
          logger: new NestLoggerAdapter(),
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
        }),
      inject: [
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },
    {
      provide: UpdatePurchasingSettingsUseCase,
      useFactory: (
        settingsRepo: PrismaPurchasingSettingsRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any
      ) =>
        new UpdatePurchasingSettingsUseCase({
          logger: new NestLoggerAdapter(),
          settingsRepo,
          idempotency,
          idGenerator: idGen,
          clock,
        }),
      inject: [
        PURCHASING_SETTINGS_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },
    {
      provide: ListAccountMappingsUseCase,
      useFactory: (
        mappingRepo: PrismaPurchasingAccountMappingRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any
      ) =>
        new ListAccountMappingsUseCase({
          logger: new NestLoggerAdapter(),
          mappingRepo,
          idempotency,
          idGenerator: idGen,
          clock,
        }),
      inject: [
        PURCHASING_ACCOUNT_MAPPING_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },
    {
      provide: UpsertAccountMappingUseCase,
      useFactory: (
        mappingRepo: PrismaPurchasingAccountMappingRepository,
        idempotency: IdempotencyStoragePort,
        idGen: any,
        clock: any
      ) =>
        new UpsertAccountMappingUseCase({
          logger: new NestLoggerAdapter(),
          mappingRepo,
          idempotency,
          idGenerator: idGen,
          clock,
        }),
      inject: [
        PURCHASING_ACCOUNT_MAPPING_REPO,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },
    {
      provide: ListSuppliersUseCase,
      useFactory: (supplierQuery: PrismaSupplierQueryAdapter) =>
        new ListSuppliersUseCase({
          logger: new NestLoggerAdapter(),
          supplierQuery,
        }),
      inject: [SUPPLIER_QUERY_PORT],
    },
    ...purchasingBillProviders,
  ],
  exports: [
    PurchasingApplication,
    PURCHASING_FINANCE_INBOX_READER,
    VENDOR_BILL_DOCUMENT_ROUTING,
    VENDOR_BILL_DOCUMENT_REVIEW,
    SupplierTopUps,
    VendorBillReviewService,
    SUPPLIER_QUERY_PORT,
  ],
})
export class PurchasingModule {}
