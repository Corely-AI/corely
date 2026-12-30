import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform";
import { VENDOR_BILL_REPO } from "./application/ports/vendor-bill-repository.port";
import { SUPPLIER_QUERY_PORT } from "./application/ports/supplier-query.port";
import { VendorBillPaymentSource } from "./application/vendor-bill-payment-source";
import { PrismaSupplierQueryAdapter } from "./infrastructure/adapters/prisma-supplier-query.adapter";
import { PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";

@Module({
  imports: [DataModule, IdentityModule, PlatformModule],
  providers: [
    PrismaVendorBillRepository,
    PrismaSupplierQueryAdapter,
    VendorBillPaymentSource,
    { provide: VENDOR_BILL_REPO, useExisting: PrismaVendorBillRepository },
    { provide: SUPPLIER_QUERY_PORT, useExisting: PrismaSupplierQueryAdapter },
  ],
  exports: [VendorBillPaymentSource],
})
export class VendorBillPaymentSourceModule {}
