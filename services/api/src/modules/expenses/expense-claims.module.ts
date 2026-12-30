import { PartyModule } from "../party/party.module";
import { MealCustomerService } from "./application/meal-customer.service";
import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { PromptModule } from "../../shared/prompts/prompt.module";
import { SpendSafetyModule } from "../spend-safety/public";
import { ApprovalPoliciesModule } from "../approvals/public";
import { DocumentsModule } from "../documents";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform";
import { PlatformCustomAttributesModule } from "../platform-custom-attributes";
import { ClaimAccessService } from "./application/claims/claim-access.service";
import { ClaimFinanceInboxQuery } from "./application/claims/claim-finance-inbox.query";
import { CLAIM_DOCUMENT_ROUTING, CLAIM_FINANCE_INBOX_READER } from "./public/finance-inbox-readers";
import { ClaimAllocationService } from "./application/claims/claim-allocation.service";
import { ClaimCommandsService } from "./application/claims/claim-commands.service";
import { ClaimDuplicatesUseCase } from "./application/claims/claim-duplicates.usecase";
import { ClaimExportsUseCase } from "./application/claims/claim-exports.usecase";
import { ClaimReceiptReadingUseCase } from "./application/claims/claim-receipt-reading.usecase";
import { ClaimReimbursementUseCase } from "./application/claims/claim-reimbursement.usecase";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
import { ClaimReviewSettingsUseCase } from "./application/claims/claim-review-settings.usecase";
import { ClaimReviewUseCase } from "./application/claims/claim-review.usecase";
import { ClaimRoutingService } from "./application/claims/claim-routing.service";
import { ExpenseClaimsUseCase } from "./application/claims/expense-claims.usecase";
import { ReceiptReaderPort } from "./application/claims/receipt-reader.port";
import { ExpenseClaimBookkeepingController } from "./http/expense-claim-bookkeeping.controller";
import { ExpenseClaimSuggestionsController } from "./http/expense-claim-suggestions.controller";
import { ExpenseClaimsController } from "./http/expense-claims.controller";
import { AiSdkReceiptReader } from "./infrastructure/claims/ai-sdk-receipt-reader";
import { ExtExpenseClaimRepository } from "./infrastructure/claims/ext-expense-claim-repository";

import { FINANCE_ORIGINALS, type FinanceOriginalsPort } from "../documents/public";
import { StaffOperationsLookup } from "../people/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../shared/ports/clock.port";
import { ClaimDocumentRouting } from "./application/claims/claim-document-routing";

/** Employee claims of the Expenses domain. They never write Expense, tax or ledger records. */
@Module({
  imports: [
    DataModule,
    SpendSafetyModule,
    KernelModule,
    PromptModule,
    IdentityModule,
    PlatformModule,
    PartyModule,
    PeopleModule,
    DocumentsModule,
    ApprovalPoliciesModule,
    PlatformCustomAttributesModule,
  ],
  controllers: [
    ExpenseClaimBookkeepingController,
    ExpenseClaimSuggestionsController,
    ExpenseClaimsController,
  ],
  providers: [
    {
      provide: CLAIM_DOCUMENT_ROUTING,
      useFactory: (
        repo: ExpenseClaimRepository,
        access: ClaimAccessService,
        claims: ExpenseClaimsUseCase,
        commands: ClaimCommandsService,
        originals: FinanceOriginalsPort,
        staff: StaffOperationsLookup,
        clock: ClockPort
      ) => new ClaimDocumentRouting(repo, access, claims, commands, originals, staff, clock),
      inject: [
        ExpenseClaimRepository,
        ClaimAccessService,
        ExpenseClaimsUseCase,
        ClaimCommandsService,
        FINANCE_ORIGINALS,
        StaffOperationsLookup,
        CLOCK_PORT_TOKEN,
      ],
    },
    MealCustomerService,
    ClaimAccessService,
    { provide: CLAIM_FINANCE_INBOX_READER, useClass: ClaimFinanceInboxQuery },
    ClaimAllocationService,
    ClaimCommandsService,
    ClaimDuplicatesUseCase,
    ClaimExportsUseCase,
    ClaimReceiptReadingUseCase,
    ClaimReimbursementUseCase,
    ClaimReviewSettingsUseCase,
    ClaimReviewUseCase,
    ClaimRoutingService,
    ExpenseClaimsUseCase,
    { provide: ReceiptReaderPort, useClass: AiSdkReceiptReader },
    { provide: ExpenseClaimRepository, useClass: ExtExpenseClaimRepository },
  ],
  exports: [
    CLAIM_FINANCE_INBOX_READER,
    CLAIM_DOCUMENT_ROUTING,
    ExpenseClaimRepository,
    ExpenseClaimsUseCase,
    ClaimReimbursementUseCase,
  ],
})
export class ExpenseClaimsModule {}
