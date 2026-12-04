import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { TaxModule } from "../tax/tax.module";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import { VendorBillVatReviewController } from "./adapters/http/vendor-bill-vat-review.controller";
import { VENDOR_BILL_VAT_BASIS } from "./application/ports/vendor-bill-vat-basis.port";
import { VendorBillVatReviewService } from "./application/vendor-bill-vat-review.service";
import { PrismaVendorBillVatBasisAdapter } from "./infrastructure/adapters/prisma-vendor-bill-vat-basis.adapter";

@Module({
  imports: [DataModule, KernelModule, IdentityModule, PlatformModule, WorkspacesModule, TaxModule],
  controllers: [VendorBillVatReviewController],
  providers: [
    VendorBillVatReviewService,
    { provide: VENDOR_BILL_VAT_BASIS, useClass: PrismaVendorBillVatBasisAdapter },
  ],
  exports: [VendorBillVatReviewService, VENDOR_BILL_VAT_BASIS],
})
export class VendorBillVatReviewModule {}
