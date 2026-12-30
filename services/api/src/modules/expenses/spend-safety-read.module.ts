import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { SpendOriginalsModule } from "../documents/spend-originals.public";
import { ExpenseClaimRepository } from "./application/claims/claim-repository.port";
import { PrismaExpenseReceiptDraftStore } from "./infrastructure/adapters/prisma-expense-receipt-draft-store";
import { ReceiptSpendSafetyReader } from "./infrastructure/adapters/receipt-spend-safety.reader";
import { ClaimSpendSafetyReader } from "./infrastructure/claims/claim-spend-safety.reader";
import { ExtExpenseClaimRepository } from "./infrastructure/claims/ext-expense-claim-repository";

@Module({
  imports: [DataModule, SpendOriginalsModule],
  providers: [
    PrismaExpenseReceiptDraftStore,
    { provide: ExpenseClaimRepository, useClass: ExtExpenseClaimRepository },
    ClaimSpendSafetyReader,
    ReceiptSpendSafetyReader,
  ],
  exports: [ClaimSpendSafetyReader, ReceiptSpendSafetyReader, PrismaExpenseReceiptDraftStore],
})
export class ExpenseSpendSafetyReadModule {}
