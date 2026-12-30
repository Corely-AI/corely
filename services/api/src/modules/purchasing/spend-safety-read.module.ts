import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { SpendOriginalsModule } from "../documents/spend-originals.public";
import { PrismaSupplierQueryAdapter } from "./infrastructure/adapters/prisma-supplier-query.adapter";
import { VendorBillReviewStoreAdapter } from "./infrastructure/adapters/vendor-bill-review-store.adapter";
import { VendorBillSpendSafetyReader } from "./infrastructure/adapters/vendor-bill-spend-safety.reader";

@Module({
  imports: [DataModule, SpendOriginalsModule],
  providers: [
    PrismaSupplierQueryAdapter,
    VendorBillReviewStoreAdapter,
    VendorBillSpendSafetyReader,
  ],
  exports: [VendorBillSpendSafetyReader],
})
export class PurchasingSpendSafetyReadModule {}
