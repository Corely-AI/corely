import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { KernelModule } from "../../shared/kernel/kernel.module";
import {
  ClaimSpendSafetyReader,
  ExpenseSpendSafetyReadModule,
  ReceiptSpendSafetyReader,
} from "../expenses/spend-safety-read.public";
import {
  PurchasingSpendSafetyReadModule,
  VendorBillSpendSafetyReader,
} from "../purchasing/spend-safety-read.public";
import {
  SPEND_READERS,
  SpendClearanceStore,
  SpendSafetyService,
} from "./application/spend-safety.service";
import { ExtSpendClearanceStore } from "./infrastructure/ext-spend-clearance.store";

@Module({
  imports: [
    DataModule,
    KernelModule,
    ExpenseSpendSafetyReadModule,
    PurchasingSpendSafetyReadModule,
  ],
  providers: [
    { provide: SpendClearanceStore, useClass: ExtSpendClearanceStore },
    {
      provide: SPEND_READERS,
      useFactory: (
        BILL: VendorBillSpendSafetyReader,
        CLAIM: ClaimSpendSafetyReader,
        RECEIPT: ReceiptSpendSafetyReader
      ) => ({ BILL, CLAIM, RECEIPT }),
      inject: [VendorBillSpendSafetyReader, ClaimSpendSafetyReader, ReceiptSpendSafetyReader],
    },
    SpendSafetyService,
  ],
  exports: [SpendSafetyService, ExpenseSpendSafetyReadModule],
})
export class SpendSafetyModule {}
