import { ForbiddenException, Module } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { DataModule, PrismaExtKvAdapter } from "@corely/data";
import { SpendSafetyModule, SpendSafetyService } from "../spend-safety/public";
import { ReceiptSpendSafetyReader } from "./infrastructure/adapters/receipt-spend-safety.reader";
import { AUDIT_PORT, UNIT_OF_WORK, type AuditPort, type UnitOfWorkPort } from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { ResendAttachmentAdapter } from "../../shared/inbound-email/resend-attachment.adapter";
import { DocumentsModule } from "../documents";
import { EXPENSE_RECEIPT_DOCUMENTS, type ExpenseReceiptDocumentsPort } from "../documents/public";
import { IdentityModule } from "../identity";
import { GetWorkspacePermissionsUseCase } from "../identity/public";
import { WorkspacesModule } from "../workspaces";
import { WORKSPACE_REPOSITORY_PORT, type WorkspaceRepositoryPort } from "../workspaces/public";
import { PartyModule } from "../party/party.module";
import { PlatformModule } from "../platform";
import { MealCustomerService } from "./application/meal-customer.service";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
import { ExpenseClaimsModule } from "./expense-claims.module";
import { ExpensesModule } from "./expenses.module";
import { ExpenseReceiptEmail } from "./application/expense-receipt-email";
import { expensePermissions } from "./application/expense-receipt-permissions";
import { CreateExpenseUseCase } from "./application/use-cases/create-expense.usecase";
import { TransitionExpenseUseCase } from "./application/use-cases/transition-expense.usecase";
import { ExpenseReceiptCollectionController } from "./http/expense-receipt-collection.controller";
import { ExpenseReceiptEmailController } from "./http/expense-receipt-email.controller";
import { ExpenseReceiptAccess } from "./http/expense-receipt-http";
import {
  RECEIPT_DOCUMENT_ROUTING,
  RECEIPT_FINANCE_INBOX_READER,
} from "./public/finance-inbox-readers";
import { ExpenseReceiptWebhookController } from "./http/expense-receipt-webhook.controller";
import { PrismaExpenseReceiptDraftStore } from "./infrastructure/adapters/prisma-expense-receipt-draft-store";

import { ReceiptDocumentRouting } from "./application/receipt-document-routing";

@Module({
  imports: [
    SpendSafetyModule,
    DataModule,
    DocumentsModule,
    IdentityModule,
    WorkspacesModule,
    ExpensesModule,
    ExpenseClaimsModule,
    PartyModule,
    PlatformModule,
  ],
  controllers: [
    ExpenseReceiptCollectionController,
    ExpenseReceiptEmailController,
    ExpenseReceiptWebhookController,
  ],
  providers: [
    ExpenseReceiptAccess,
    MealCustomerService,
    PrismaExpenseReceiptDraftStore,
    {
      provide: RECEIPT_DOCUMENT_ROUTING,
      useFactory: (drafts: PrismaExpenseReceiptDraftStore, kv: PrismaExtKvAdapter) =>
        new ReceiptDocumentRouting(drafts, kv),
      inject: [PrismaExpenseReceiptDraftStore, PrismaExtKvAdapter],
    },
    { provide: RECEIPT_FINANCE_INBOX_READER, useExisting: PrismaExpenseReceiptDraftStore },
    ResendAttachmentAdapter,
    {
      provide: ExpenseReceiptEmail,
      useFactory: (
        store: PrismaExpenseReceiptDraftStore,
        unitOfWork: UnitOfWorkPort,
        audit: AuditPort,
        documents: ExpenseReceiptDocumentsPort,
        workspaces: WorkspaceRepositoryPort,
        permissions: GetWorkspacePermissionsUseCase,
        provider: ResendAttachmentAdapter,
        create: CreateExpenseUseCase,
        transition: TransitionExpenseUseCase,
        routing: ReceiptDocumentRouting,
        claimSettings: ExpenseClaimRepository,
        mealCustomers: MealCustomerService,
        env: EnvService,
        safety: SpendSafetyService,
        spendReceipts: ReceiptSpendSafetyReader
      ) =>
        new ExpenseReceiptEmail({
          store,
          safety,
          spendReceipts,
          unitOfWork,
          audit,
          documents,
          log: new NestLoggerAdapter(),
          domain: env.RESEND_API_KEY ? env.getValue("EXPENSE_EMAIL_DOMAIN") : undefined,
          secret: env.getValue("EXPENSE_EMAIL_RESEND_WEBHOOK_SECRET"),
          tenantForWorkspace: (id) => workspaces.findActiveTenantForWorkspace(id),
          workspaceForSlug: async (slug) => {
            const workspace = await workspaces.getWorkspaceBySlug(slug);
            return workspace ? { tenantId: workspace.tenantId, workspaceId: workspace.id } : null;
          },
          canClaim: async (scope, userId) => {
            try {
              const result = await permissions.execute({ ...scope, userId });
              const access = expensePermissions(result.permissions);
              return access.read && access.write;
            } catch (error) {
              if (error instanceof ForbiddenException) {
                return false;
              }
              throw error;
            }
          },
          requireMealParticipants: async (scope, tx) =>
            (await claimSettings.settings(scope, tx))?.requireMealParticipants ?? false,
          validateMealCustomer: (actor, partyId, tx) =>
            mealCustomers.assertReferenceAllowed(partyId, actor, tx),
          download: (emailId, attachmentId) => provider.download(emailId, attachmentId),
          routingState: (actor, id, tx) => routing.journal.state(actor, id, tx),
          submit: async (actor, input, tx) => {
            const expense = await create.createFromReceipt(input, actor, tx);
            await transition.submitFromReceipt(expense, actor, tx);
          },
        }),
      inject: [
        PrismaExpenseReceiptDraftStore,
        UNIT_OF_WORK,
        AUDIT_PORT,
        EXPENSE_RECEIPT_DOCUMENTS,
        WORKSPACE_REPOSITORY_PORT,
        GetWorkspacePermissionsUseCase,
        ResendAttachmentAdapter,
        CreateExpenseUseCase,
        TransitionExpenseUseCase,
        RECEIPT_DOCUMENT_ROUTING,
        ExpenseClaimRepository,
        MealCustomerService,
        EnvService,
        SpendSafetyService,
        ReceiptSpendSafetyReader,
      ],
    },
  ],
  exports: [ExpenseReceiptEmail, RECEIPT_FINANCE_INBOX_READER, RECEIPT_DOCUMENT_ROUTING],
})
export class ExpenseReceiptEmailModule {}
