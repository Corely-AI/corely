import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { KernelModule } from "../../shared/kernel/kernel.module";
import {
  ClaimPaymentSource,
  ClaimPaymentSourceModule,
} from "../expenses/claim-payment-source.public";
import { IdentityModule } from "../identity";
import {
  VendorBillPaymentSource,
  VendorBillPaymentSourceModule,
} from "../purchasing/vendor-bill-payment-source.public";
import { SpendSafetyModule } from "../spend-safety/public";
import { WorkspacesModule } from "../workspaces";
import { PaymentBatchController } from "./adapters/http/payment-batch.controller";
import { PaymentBatchStore } from "./application/payment-batch-store";
import { PAYMENT_SOURCE_READERS, PaymentBatchService } from "./application/payment-batch.service";
import { ExtPaymentBatchStore } from "./infrastructure/ext-payment-batch.store";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    WorkspacesModule,
    SpendSafetyModule,
    ClaimPaymentSourceModule,
    VendorBillPaymentSourceModule,
  ],
  controllers: [PaymentBatchController],
  providers: [
    { provide: PaymentBatchStore, useClass: ExtPaymentBatchStore },
    {
      provide: PAYMENT_SOURCE_READERS,
      useFactory: (BILL: VendorBillPaymentSource, CLAIM: ClaimPaymentSource) => ({ BILL, CLAIM }),
      inject: [VendorBillPaymentSource, ClaimPaymentSource],
    },
    PaymentBatchService,
  ],
  exports: [PaymentBatchService],
})
export class PaymentBatchModule {}
