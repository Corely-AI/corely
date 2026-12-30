import { SourceTaxSnapshotWriter, PrismaSourceTaxSnapshotWriter } from "../tax/public";
import { expenseSubmissionPolicies } from "./expense-extensions";
import { Module } from "@nestjs/common";
import { WorkspacesModule } from "../workspaces";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { OUTBOX_PORT, AUDIT_PORT, UNIT_OF_WORK, type UnitOfWorkPort } from "@corely/kernel";
import type { OutboxPort } from "@corely/kernel";
import {
  DataModule,
  CustomFieldDefinitionRepository,
  CustomFieldIndexRepository,
} from "@corely/data";
import { ExpenseReceiptAccessGuard } from "./http/expense-receipt-access.guard";
import { ExpensesController } from "./http/expenses.controller";
import {
  IdempotencyStoragePort,
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
} from "../../shared/ports/idempotency-storage.port";
import type { AuditPort } from "../../shared/ports/audit.port";
import { IdGeneratorPort, ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import { ClockPort, CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { EXPENSE_REPOSITORY } from "./application/ports/expense-repository.port";
import { ArchiveExpenseUseCase } from "./application/use-cases/archive-expense.usecase";
import { ExpenseMcpUseCase } from "./application/use-cases/expense-mcp.usecase";
import { CreateExpenseUseCase } from "./application/use-cases/create-expense.usecase";
import { ListExpensesUseCase } from "./application/use-cases/list-expenses.usecase";
import { GetExpenseUseCase } from "./application/use-cases/get-expense.usecase";
import { UpdateExpenseUseCase } from "./application/use-cases/update-expense.usecase";
import { UnarchiveExpenseUseCase } from "./application/use-cases/unarchive-expense.usecase";
import { TransitionExpenseUseCase } from "./application/use-cases/transition-expense.usecase";
import { PrismaExpenseRepository } from "./infrastructure/adapters/prisma-expense-repository.adapter";
import {
  COMPANY_EXPENSE_DOCUMENT_ROUTING,
  EXPENSE_FINANCE_INBOX_READER,
} from "./public/finance-inbox-readers";
import { PrismaGiftThresholdQueryAdapter } from "./infrastructure/adapters/prisma-gift-threshold-query.adapter";
import { KernelModule } from "../../shared/kernel/kernel.module";
import {
  CUSTOM_FIELDS_WRITE_PORT,
  DIMENSIONS_WRITE_PORT,
  type CustomFieldsWritePort,
  type DimensionsWritePort,
  PlatformCustomAttributesModule,
  ResolveEntityIdsByCustomFieldFiltersUseCase,
  ResolveEntityIdsByDimensionFiltersUseCase,
} from "../platform-custom-attributes";
import { GIFT_THRESHOLD_QUERY_PORT } from "./application/ports/gift-threshold-query.port";
import type { GiftThresholdQueryPort } from "./application/ports/gift-threshold-query.port";

import { DocumentsModule } from "../documents";
import { FINANCE_ORIGINALS, type FinanceOriginalsPort } from "../documents/public";
import { CompanyExpenseDocumentRouting } from "./application/company-expense-document-routing";
import { SpendSafetyModule, SpendSafetyService } from "../spend-safety/public";
import { ExpenseClaimsModule } from "./expense-claims.module";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
import { PrismaExpenseReceiptDraftStore } from "./infrastructure/adapters/prisma-expense-receipt-draft-store";
import { ReceiptSpendSafetyReader } from "./infrastructure/adapters/receipt-spend-safety.reader";
import { RoutedExpenseSubmission } from "./application/routed-expense-submission";

@Module({
  imports: [
    DataModule,
    KernelModule,
    PlatformCustomAttributesModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    DocumentsModule,
    ExpenseClaimsModule,
    SpendSafetyModule,
  ],
  controllers: [ExpensesController],
  providers: [
    {
      provide: COMPANY_EXPENSE_DOCUMENT_ROUTING,
      useFactory: (
        repo: PrismaExpenseRepository,
        create: CreateExpenseUseCase,
        originals: FinanceOriginalsPort,
        audit: AuditPort,
        clock: ClockPort,
        transition: TransitionExpenseUseCase,
        outbox: OutboxPort
      ) =>
        new CompanyExpenseDocumentRouting(
          repo,
          create,
          originals,
          audit,
          clock,
          transition,
          outbox
        ),
      inject: [
        PrismaExpenseRepository,
        CreateExpenseUseCase,
        FINANCE_ORIGINALS,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        TransitionExpenseUseCase,
        OUTBOX_PORT,
      ],
    },
    { provide: SourceTaxSnapshotWriter, useClass: PrismaSourceTaxSnapshotWriter },
    ExpenseReceiptAccessGuard,
    ExpenseMcpUseCase,
    // Repository
    PrismaExpenseRepository,
    { provide: EXPENSE_FINANCE_INBOX_READER, useExisting: PrismaExpenseRepository },
    { provide: EXPENSE_REPOSITORY, useExisting: PrismaExpenseRepository },

    // Gift threshold query (DE deductibility)
    PrismaGiftThresholdQueryAdapter,
    { provide: GIFT_THRESHOLD_QUERY_PORT, useExisting: PrismaGiftThresholdQueryAdapter },

    // Use Cases
    {
      provide: RoutedExpenseSubmission,
      useFactory: (
        repo: PrismaExpenseRepository,
        originals: FinanceOriginalsPort,
        receipts: PrismaExpenseReceiptDraftStore,
        claims: ExpenseClaimRepository,
        receiptFacts: ReceiptSpendSafetyReader,
        safety: SpendSafetyService
      ) => new RoutedExpenseSubmission(repo, originals, receipts, claims, receiptFacts, safety),
      inject: [
        EXPENSE_REPOSITORY,
        FINANCE_ORIGINALS,
        PrismaExpenseReceiptDraftStore,
        ExpenseClaimRepository,
        ReceiptSpendSafetyReader,
        SpendSafetyService,
      ],
    },
    {
      provide: CreateExpenseUseCase,
      useFactory: (
        repo: PrismaExpenseRepository,
        outbox: OutboxPort,
        audit: AuditPort,
        idempotency: IdempotencyStoragePort,
        idGen: IdGeneratorPort,
        clock: ClockPort,
        customDefs: CustomFieldDefinitionRepository,
        customIndexes: CustomFieldIndexRepository,
        dimensionsWritePort: DimensionsWritePort,
        customFieldsWritePort: CustomFieldsWritePort,
        snapshots: SourceTaxSnapshotWriter,
        giftThresholdQuery: GiftThresholdQueryPort
      ) =>
        new CreateExpenseUseCase(
          repo,
          outbox,
          audit,
          idempotency,
          idGen,
          clock,
          customDefs,
          customIndexes,
          dimensionsWritePort,
          customFieldsWritePort,
          snapshots,
          giftThresholdQuery
        ),

      inject: [
        EXPENSE_REPOSITORY,
        OUTBOX_PORT,
        AUDIT_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        CustomFieldDefinitionRepository,
        CustomFieldIndexRepository,
        DIMENSIONS_WRITE_PORT,
        CUSTOM_FIELDS_WRITE_PORT,
        SourceTaxSnapshotWriter,
        GIFT_THRESHOLD_QUERY_PORT,
      ],
    },
    {
      provide: ArchiveExpenseUseCase,
      useFactory: (
        repo: PrismaExpenseRepository,
        clock: ClockPort,
        audit: AuditPort,
        outbox: OutboxPort,
        dims: DimensionsWritePort,
        customs: CustomFieldsWritePort
      ) => new ArchiveExpenseUseCase(repo, clock, audit, outbox, dims, customs),
      inject: [
        EXPENSE_REPOSITORY,
        CLOCK_PORT_TOKEN,
        AUDIT_PORT,
        OUTBOX_PORT,
        DIMENSIONS_WRITE_PORT,
        CUSTOM_FIELDS_WRITE_PORT,
      ],
    },
    {
      provide: UnarchiveExpenseUseCase,
      useFactory: (repo: PrismaExpenseRepository, audit: AuditPort) =>
        new UnarchiveExpenseUseCase(repo, audit),
      inject: [EXPENSE_REPOSITORY, AUDIT_PORT],
    },
    {
      provide: TransitionExpenseUseCase,
      useFactory: (
        repo: PrismaExpenseRepository,
        audit: AuditPort,
        outbox: OutboxPort,
        submission: RoutedExpenseSubmission,
        work: UnitOfWorkPort
      ) =>
        new TransitionExpenseUseCase(repo, audit, outbox, expenseSubmissionPolicies, {
          submission,
          work,
        }),
      inject: [EXPENSE_REPOSITORY, AUDIT_PORT, OUTBOX_PORT, RoutedExpenseSubmission, UNIT_OF_WORK],
    },
    {
      provide: ListExpensesUseCase,
      useFactory: (
        repo: PrismaExpenseRepository,
        resolveByDimensions: ResolveEntityIdsByDimensionFiltersUseCase,
        resolveByCustomFields: ResolveEntityIdsByCustomFieldFiltersUseCase
      ) => new ListExpensesUseCase(repo, resolveByDimensions, resolveByCustomFields),
      inject: [
        EXPENSE_REPOSITORY,
        ResolveEntityIdsByDimensionFiltersUseCase,
        ResolveEntityIdsByCustomFieldFiltersUseCase,
      ],
    },
    {
      provide: GetExpenseUseCase,
      useFactory: (repo: PrismaExpenseRepository) => new GetExpenseUseCase(repo),
      inject: [EXPENSE_REPOSITORY],
    },
    {
      provide: UpdateExpenseUseCase,
      useFactory: (
        repo: PrismaExpenseRepository,
        audit: AuditPort,
        clock: ClockPort,
        snapshots: SourceTaxSnapshotWriter,
        customDefs: CustomFieldDefinitionRepository,
        customIndexes: CustomFieldIndexRepository,
        dims: DimensionsWritePort,
        customs: CustomFieldsWritePort,
        giftThresholdQuery: GiftThresholdQueryPort
      ) =>
        new UpdateExpenseUseCase(
          repo,
          audit,
          clock,
          snapshots,
          customDefs,
          customIndexes,
          dims,
          customs,
          giftThresholdQuery
        ),
      inject: [
        EXPENSE_REPOSITORY,
        AUDIT_PORT,
        CLOCK_PORT_TOKEN,
        SourceTaxSnapshotWriter,
        CustomFieldDefinitionRepository,
        CustomFieldIndexRepository,
        DIMENSIONS_WRITE_PORT,
        CUSTOM_FIELDS_WRITE_PORT,
        GIFT_THRESHOLD_QUERY_PORT,
      ],
    },
  ],
  exports: [
    COMPANY_EXPENSE_DOCUMENT_ROUTING,
    CreateExpenseUseCase,
    ExpenseMcpUseCase,
    GetExpenseUseCase,
    ListExpensesUseCase,
    TransitionExpenseUseCase,
    EXPENSE_FINANCE_INBOX_READER,
  ],
})
export class ExpensesModule {}
