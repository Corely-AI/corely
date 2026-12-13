import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { ApprovalPoliciesModule } from "../approvals/public";
import { DocumentsModule } from "../documents";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform";
import { PlatformCustomAttributesModule } from "../platform-custom-attributes";
import { ClaimAccessService } from "./application/claims/claim-access.service";
import { ClaimAllocationService } from "./application/claims/claim-allocation.service";
import { ClaimCommandsService } from "./application/claims/claim-commands.service";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
import { ClaimReviewSettingsUseCase } from "./application/claims/claim-review-settings.usecase";
import { ClaimReviewUseCase } from "./application/claims/claim-review.usecase";
import { ClaimRoutingService } from "./application/claims/claim-routing.service";
import { ExpenseClaimsUseCase } from "./application/claims/expense-claims.usecase";
import { ExpenseClaimsController } from "./http/expense-claims.controller";
import { ExtExpenseClaimRepository } from "./infrastructure/claims/ext-expense-claim-repository";

/** Employee claims of the Expenses domain. They never write Expense, tax or ledger records. */
@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    PeopleModule,
    DocumentsModule,
    ApprovalPoliciesModule,
    PlatformCustomAttributesModule,
  ],
  controllers: [ExpenseClaimsController],
  providers: [
    ClaimAccessService,
    ClaimAllocationService,
    ClaimCommandsService,
    ClaimReviewSettingsUseCase,
    ClaimReviewUseCase,
    ClaimRoutingService,
    ExpenseClaimsUseCase,
    { provide: ExpenseClaimRepository, useClass: ExtExpenseClaimRepository },
  ],
})
export class ExpenseClaimsModule {}
