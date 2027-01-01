import { PurchasingApplication } from "./application/purchasing.application";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import {
  type IdempotencyStoragePort,
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
} from "../../shared/ports/idempotency-storage.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { AccountingApplication, AccountingLedgerQueries } from "../accounting/public";
import { TenantEntitlementService } from "../platform/public";
import { SpendSafetyService } from "../spend-safety/public";
import { type PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { type PrismaBillPaymentRepository } from "./infrastructure/adapters/prisma-bill-payment-repository.adapter";
import { type PrismaPurchasingSettingsRepository } from "./infrastructure/adapters/prisma-settings-repository.adapter";
import { type PrismaPurchasingAccountMappingRepository } from "./infrastructure/adapters/prisma-account-mapping-repository.adapter";
import { type PrismaSupplierQueryAdapter } from "./infrastructure/adapters/prisma-supplier-query.adapter";
import { VENDOR_BILL_REPO } from "./application/ports/vendor-bill-repository.port";
import { BILL_PAYMENT_REPO } from "./application/ports/bill-payment-repository.port";
import { PURCHASING_SETTINGS_REPO } from "./application/ports/settings-repository.port";
import { PURCHASING_ACCOUNT_MAPPING_REPO } from "./application/ports/account-mapping-repository.port";
import { SUPPLIER_QUERY_PORT } from "./application/ports/supplier-query.port";
import { CreatePurchaseOrderUseCase } from "./application/use-cases/create-purchase-order.usecase";
import { UpdatePurchaseOrderUseCase } from "./application/use-cases/update-purchase-order.usecase";
import { ApprovePurchaseOrderUseCase } from "./application/use-cases/approve-purchase-order.usecase";
import { SendPurchaseOrderUseCase } from "./application/use-cases/send-purchase-order.usecase";
import { ReceivePurchaseOrderUseCase } from "./application/use-cases/receive-purchase-order.usecase";
import { ClosePurchaseOrderUseCase } from "./application/use-cases/close-purchase-order.usecase";
import { CancelPurchaseOrderUseCase } from "./application/use-cases/cancel-purchase-order.usecase";
import { GetPurchaseOrderUseCase } from "./application/use-cases/get-purchase-order.usecase";
import { ListPurchaseOrdersUseCase } from "./application/use-cases/list-purchase-orders.usecase";
import { CreateVendorBillUseCase } from "./application/use-cases/create-vendor-bill.usecase";
import { UpdateVendorBillUseCase } from "./application/use-cases/update-vendor-bill.usecase";
import { ApproveVendorBillUseCase } from "./application/use-cases/approve-vendor-bill.usecase";
import { PostVendorBillUseCase } from "./application/use-cases/post-vendor-bill.usecase";
import { VoidVendorBillUseCase } from "./application/use-cases/void-vendor-bill.usecase";
import { GetVendorBillUseCase } from "./application/use-cases/get-vendor-bill.usecase";
import { ListVendorBillsUseCase } from "./application/use-cases/list-vendor-bills.usecase";
import { RecordBillPaymentUseCase } from "./application/use-cases/record-bill-payment.usecase";
import { ListBillPaymentsUseCase } from "./application/use-cases/list-bill-payments.usecase";
import { ReverseBillPaymentUseCase } from "./application/use-cases/reverse-bill-payment.usecase";
import { GetPurchasingSettingsUseCase } from "./application/use-cases/get-purchasing-settings.usecase";
import { UpdatePurchasingSettingsUseCase } from "./application/use-cases/update-purchasing-settings.usecase";
import { ListAccountMappingsUseCase } from "./application/use-cases/list-account-mappings.usecase";
import { UpsertAccountMappingUseCase } from "./application/use-cases/upsert-account-mapping.usecase";
import { ListSuppliersUseCase } from "./application/use-cases/list-suppliers.usecase";
import type { Provider } from "@nestjs/common";
import type { ClockPort, IdGeneratorPort } from "@corely/kernel";
import { WORKSPACE_REPOSITORY_PORT, type WorkspaceRepositoryPort } from "../workspaces/public";
import {
  VENDOR_BILL_VAT_BASIS,
  type VendorBillVatBasisPort,
} from "./application/ports/vendor-bill-vat-basis.port";
import { VendorBillVatReviewService } from "./application/vendor-bill-vat-review.service";
import { VietnameseVendorBillPosting } from "./application/vietnamese-vendor-bill-posting";

import type { VendorBillDeps } from "./application/use-cases/purchasing-bill.deps";
import { VendorBillReviewService } from "./application/vendor-bill-review";

function vendorBillProvider(UseCase: new (deps: VendorBillDeps) => object): Provider {
  return {
    provide: UseCase,
    useFactory: (
      repo: PrismaVendorBillRepository,
      settingsRepo: PrismaPurchasingSettingsRepository,
      mappingRepo: PrismaPurchasingAccountMappingRepository,
      idempotency: IdempotencyStoragePort,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      supplierQuery: PrismaSupplierQueryAdapter,
      accounting: AccountingApplication,
      ledger: AccountingLedgerQueries,
      audit: AuditPort,
      vietnamesePosting: VietnameseVendorBillPosting,
      workspaces: WorkspaceRepositoryPort,
      unitOfWork: UnitOfWorkPort,
      review: VendorBillReviewService,
      safety: SpendSafetyService,
      outbox: OutboxPort
    ) =>
      new UseCase({
        workspaces,
        unitOfWork,
        logger: new NestLoggerAdapter(),
        repo,
        settingsRepo,
        mappingRepo,
        idempotency,
        idGenerator,
        clock,
        supplierQuery,
        accounting,
        ledger,
        audit,
        outbox,
        review,
        safety,
        vietnamesePosting,
      }),
    inject: [
      VENDOR_BILL_REPO,
      PURCHASING_SETTINGS_REPO,
      PURCHASING_ACCOUNT_MAPPING_REPO,
      IDEMPOTENCY_STORAGE_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      SUPPLIER_QUERY_PORT,
      AccountingApplication,
      AccountingLedgerQueries,
      AUDIT_PORT,
      VietnameseVendorBillPosting,
      WORKSPACE_REPOSITORY_PORT,
      UNIT_OF_WORK,
      VendorBillReviewService,
      SpendSafetyService,
      OUTBOX_PORT,
    ],
  };
}

export const purchasingBillProviders: Provider[] = [
  {
    provide: VietnameseVendorBillPosting,
    useFactory: (
      workspaces: WorkspaceRepositoryPort,
      entitlements: TenantEntitlementService,
      basis: VendorBillVatBasisPort,
      reviews: VendorBillVatReviewService,
      bills: PrismaVendorBillRepository,
      payments: PrismaBillPaymentRepository,
      accounting: AccountingApplication,
      ledger: AccountingLedgerQueries,
      audit: AuditPort,
      clock: ClockPort,
      ids: IdGeneratorPort,
      idempotency: IdempotencyStoragePort,
      safety: SpendSafetyService,
      outbox: OutboxPort
    ) =>
      new VietnameseVendorBillPosting({
        workspaces,
        entitlements,
        basis,
        reviews,
        bills,
        payments,
        accounting,
        ledger,
        audit,
        clock,
        ids,
        idempotency,
        safety,
        outbox,
      }),
    inject: [
      WORKSPACE_REPOSITORY_PORT,
      TenantEntitlementService,
      VENDOR_BILL_VAT_BASIS,
      VendorBillVatReviewService,
      VENDOR_BILL_REPO,
      BILL_PAYMENT_REPO,
      AccountingApplication,
      AccountingLedgerQueries,
      AUDIT_PORT,
      CLOCK_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      IDEMPOTENCY_STORAGE_PORT_TOKEN,
      SpendSafetyService,
      OUTBOX_PORT,
    ],
  },
  vendorBillProvider(CreateVendorBillUseCase),
  vendorBillProvider(UpdateVendorBillUseCase),
  vendorBillProvider(ApproveVendorBillUseCase),
  vendorBillProvider(PostVendorBillUseCase),
  vendorBillProvider(VoidVendorBillUseCase),
  vendorBillProvider(GetVendorBillUseCase),
  vendorBillProvider(ListVendorBillsUseCase),
  {
    provide: RecordBillPaymentUseCase,
    useFactory: (
      billRepo: PrismaVendorBillRepository,
      paymentRepo: PrismaBillPaymentRepository,
      settingsRepo: PrismaPurchasingSettingsRepository,
      idempotency: IdempotencyStoragePort,
      idGen: IdGeneratorPort,
      clock: ClockPort,
      accounting: AccountingApplication,
      audit: AuditPort,
      vietnamesePosting: VietnameseVendorBillPosting,
      workspaces: WorkspaceRepositoryPort,
      unitOfWork: UnitOfWorkPort,
      safety: SpendSafetyService,
      outbox: OutboxPort
    ) =>
      new RecordBillPaymentUseCase({
        workspaces,
        unitOfWork,
        safety,
        outbox,
        logger: new NestLoggerAdapter(),
        billRepo,
        paymentRepo,
        settingsRepo,
        idempotency,
        idGenerator: idGen,
        clock,
        accounting,
        audit,
        vietnamesePosting,
      }),
    inject: [
      VENDOR_BILL_REPO,
      BILL_PAYMENT_REPO,
      PURCHASING_SETTINGS_REPO,
      IDEMPOTENCY_STORAGE_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AccountingApplication,
      AUDIT_PORT,
      VietnameseVendorBillPosting,
      WORKSPACE_REPOSITORY_PORT,
      UNIT_OF_WORK,
      SpendSafetyService,
      OUTBOX_PORT,
    ],
  },
  {
    provide: ReverseBillPaymentUseCase,
    useFactory: (
      billRepo: PrismaVendorBillRepository,
      paymentRepo: PrismaBillPaymentRepository,
      settingsRepo: PrismaPurchasingSettingsRepository,
      idempotency: IdempotencyStoragePort,
      idGen: IdGeneratorPort,
      clock: ClockPort,
      accounting: AccountingApplication,
      audit: AuditPort,
      vietnamesePosting: VietnameseVendorBillPosting,
      workspaces: WorkspaceRepositoryPort,
      unitOfWork: UnitOfWorkPort
    ) =>
      new ReverseBillPaymentUseCase({
        workspaces,
        unitOfWork,
        logger: new NestLoggerAdapter(),
        billRepo,
        paymentRepo,
        settingsRepo,
        idempotency,
        idGenerator: idGen,
        clock,
        accounting,
        audit,
        vietnamesePosting,
      }),
    inject: [
      VENDOR_BILL_REPO,
      BILL_PAYMENT_REPO,
      PURCHASING_SETTINGS_REPO,
      IDEMPOTENCY_STORAGE_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AccountingApplication,
      AUDIT_PORT,
      VietnameseVendorBillPosting,
      WORKSPACE_REPOSITORY_PORT,
      UNIT_OF_WORK,
    ],
  },
  {
    provide: ListBillPaymentsUseCase,
    useFactory: (
      billRepo: PrismaVendorBillRepository,
      paymentRepo: PrismaBillPaymentRepository,
      settingsRepo: PrismaPurchasingSettingsRepository,
      idempotency: IdempotencyStoragePort,
      idGen: IdGeneratorPort,
      clock: ClockPort,
      accounting: AccountingApplication,
      audit: AuditPort
    ) =>
      new ListBillPaymentsUseCase({
        logger: new NestLoggerAdapter(),
        billRepo,
        paymentRepo,
        settingsRepo,
        idempotency,
        idGenerator: idGen,
        clock,
        accounting,
        audit,
      }),
    inject: [
      VENDOR_BILL_REPO,
      BILL_PAYMENT_REPO,
      PURCHASING_SETTINGS_REPO,
      IDEMPOTENCY_STORAGE_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AccountingApplication,
      AUDIT_PORT,
    ],
  },
  {
    provide: PurchasingApplication,
    useFactory: (
      createPurchaseOrder: CreatePurchaseOrderUseCase,
      updatePurchaseOrder: UpdatePurchaseOrderUseCase,
      approvePurchaseOrder: ApprovePurchaseOrderUseCase,
      sendPurchaseOrder: SendPurchaseOrderUseCase,
      receivePurchaseOrder: ReceivePurchaseOrderUseCase,
      closePurchaseOrder: ClosePurchaseOrderUseCase,
      cancelPurchaseOrder: CancelPurchaseOrderUseCase,
      getPurchaseOrder: GetPurchaseOrderUseCase,
      listPurchaseOrders: ListPurchaseOrdersUseCase,
      createVendorBill: CreateVendorBillUseCase,
      updateVendorBill: UpdateVendorBillUseCase,
      approveVendorBill: ApproveVendorBillUseCase,
      postVendorBill: PostVendorBillUseCase,
      voidVendorBill: VoidVendorBillUseCase,
      getVendorBill: GetVendorBillUseCase,
      listVendorBills: ListVendorBillsUseCase,
      recordBillPayment: RecordBillPaymentUseCase,
      listBillPayments: ListBillPaymentsUseCase,
      reverseBillPayment: ReverseBillPaymentUseCase,
      getSettings: GetPurchasingSettingsUseCase,
      updateSettings: UpdatePurchasingSettingsUseCase,
      listAccountMappings: ListAccountMappingsUseCase,
      upsertAccountMapping: UpsertAccountMappingUseCase,
      listSuppliers: ListSuppliersUseCase,
      vietnamesePosting: VietnameseVendorBillPosting
    ) =>
      new PurchasingApplication(
        createPurchaseOrder,
        updatePurchaseOrder,
        approvePurchaseOrder,
        sendPurchaseOrder,
        receivePurchaseOrder,
        closePurchaseOrder,
        cancelPurchaseOrder,
        getPurchaseOrder,
        listPurchaseOrders,
        createVendorBill,
        updateVendorBill,
        approveVendorBill,
        postVendorBill,
        voidVendorBill,
        getVendorBill,
        listVendorBills,
        recordBillPayment,
        listBillPayments,
        reverseBillPayment,
        getSettings,
        updateSettings,
        listAccountMappings,
        upsertAccountMapping,
        listSuppliers,
        vietnamesePosting
      ),
    inject: [
      CreatePurchaseOrderUseCase,
      UpdatePurchaseOrderUseCase,
      ApprovePurchaseOrderUseCase,
      SendPurchaseOrderUseCase,
      ReceivePurchaseOrderUseCase,
      ClosePurchaseOrderUseCase,
      CancelPurchaseOrderUseCase,
      GetPurchaseOrderUseCase,
      ListPurchaseOrdersUseCase,
      CreateVendorBillUseCase,
      UpdateVendorBillUseCase,
      ApproveVendorBillUseCase,
      PostVendorBillUseCase,
      VoidVendorBillUseCase,
      GetVendorBillUseCase,
      ListVendorBillsUseCase,
      RecordBillPaymentUseCase,
      ListBillPaymentsUseCase,
      ReverseBillPaymentUseCase,
      GetPurchasingSettingsUseCase,
      UpdatePurchasingSettingsUseCase,
      ListAccountMappingsUseCase,
      UpsertAccountMappingUseCase,
      ListSuppliersUseCase,
      VietnameseVendorBillPosting,
    ],
  },
];
