import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents";
import { IdentityModule } from "../identity";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform";
import { PlatformCustomAttributesModule } from "../platform-custom-attributes";
import { ClaimAccessService } from "./application/claims/claim-access.service";
import { ClaimAllocationService } from "./application/claims/claim-allocation.service";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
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
    PlatformCustomAttributesModule,
  ],
  controllers: [ExpenseClaimsController],
  providers: [
    ClaimAccessService,
    ClaimAllocationService,
    ExpenseClaimsUseCase,
    { provide: ExpenseClaimRepository, useClass: ExtExpenseClaimRepository },
  ],
})
export class ExpenseClaimsModule {}
