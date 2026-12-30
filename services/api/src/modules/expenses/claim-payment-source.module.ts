import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { DocumentsModule } from "../documents";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { ClaimAccessService } from "./application/claims/claim-access.service";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
import { ClaimPaymentSource } from "./application/claims/claim-payment-source";
import { ExtExpenseClaimRepository } from "./infrastructure/claims/ext-expense-claim-repository";

@Module({
  imports: [DataModule, DocumentsModule, IdentityModule, PlatformModule],
  providers: [
    ClaimAccessService,
    { provide: ExpenseClaimRepository, useClass: ExtExpenseClaimRepository },
    ClaimPaymentSource,
  ],
  exports: [ClaimPaymentSource],
})
export class ClaimPaymentSourceModule {}
