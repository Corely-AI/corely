import { ApprovalPoliciesModule } from "../approvals/public";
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
import { SpendOriginalsModule } from "../documents/spend-originals.public";
import { PaymentBatchHandoffController } from "./adapters/http/payment-batch-handoff.controller";
import { CLI_PAYMENT_HANDOFF_READER } from "./application/cli-payment-handoff-reader.token";
import { PaymentBatchHandoffService } from "./application/payment-batch-handoff.service";
import { PaymentBatchHandoffStore } from "./infrastructure/payment-batch-handoff.store";
import { PaymentBatchController } from "./adapters/http/payment-batch.controller";
import { PaymentBatchStore } from "./application/payment-batch-store";
import { PAYMENT_SOURCE_READERS, PaymentBatchService } from "./application/payment-batch.service";
import { ExtPaymentBatchStore } from "./infrastructure/ext-payment-batch.store";

@Module({
  imports: [
    DataModule,
    ApprovalPoliciesModule,
    KernelModule,
    IdentityModule,
    WorkspacesModule,
    SpendSafetyModule,
    SpendOriginalsModule,
    ClaimPaymentSourceModule,
    VendorBillPaymentSourceModule,
  ],
  controllers: [PaymentBatchController, PaymentBatchHandoffController],
  providers: [
    { provide: PaymentBatchStore, useClass: ExtPaymentBatchStore },
    {
      provide: PAYMENT_SOURCE_READERS,
      useFactory: (BILL: VendorBillPaymentSource, CLAIM: ClaimPaymentSource) => ({ BILL, CLAIM }),
      inject: [VendorBillPaymentSource, ClaimPaymentSource],
    },
    PaymentBatchService,
    PaymentBatchHandoffService,
    { provide: CLI_PAYMENT_HANDOFF_READER, useExisting: PaymentBatchHandoffService },
    PaymentBatchHandoffStore,
  ],
  exports: [PaymentBatchService, PaymentBatchHandoffService, CLI_PAYMENT_HANDOFF_READER],
})
export class PaymentBatchModule {}
