import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { KernelModule } from "../../../shared/kernel/kernel.module";
import { DocumentsModule } from "../../documents/documents.module";
import { ClaimPaymentSourceModule } from "../../expenses/claim-payment-source.public";
import { ExpenseClaimsModule } from "../../expenses/payment-reconciliation.public";
import { IdentityModule } from "../../identity";
import { PurchasingModule } from "../../purchasing/payment-reconciliation.public";
import { VendorBillPaymentSourceModule } from "../../purchasing/vendor-bill-payment-source.public";
import { SpendSafetyModule } from "../../spend-safety/public";
import { WorkspacesModule } from "../../workspaces";
import { CliPaymentBatchController } from "../adapters/http/cli-payment-batch.controller";
import { PaymentBatchModule } from "../public";
import { PaymentReconciliationController } from "./payment-reconciliation.controller";
import { PaymentReconciliationService } from "./payment-reconciliation.service";
import { PaymentReconciliationStore } from "../infrastructure/payment-reconciliation.store";

@Module({
  imports: [
    DataModule,
    KernelModule,
    DocumentsModule,
    PaymentBatchModule,
    ClaimPaymentSourceModule,
    ExpenseClaimsModule,
    VendorBillPaymentSourceModule,
    PurchasingModule,
    SpendSafetyModule,
    WorkspacesModule,
    IdentityModule,
  ],
  controllers: [PaymentReconciliationController, CliPaymentBatchController],
  providers: [PaymentReconciliationService, PaymentReconciliationStore],
  exports: [PaymentReconciliationService],
})
export class PaymentReconciliationModule {}
