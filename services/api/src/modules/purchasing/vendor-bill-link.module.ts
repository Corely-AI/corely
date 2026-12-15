import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { IdentityModule } from "../identity";
import { GetWorkspacePermissionsUseCase } from "../identity/public";
import { PlatformModule } from "../platform";
import { TenantEntitlementService } from "../platform/public";
import { VendorBillLinkAccess } from "./application/vendor-bill-link-access";
import { PrismaVendorBillRepository } from "./infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { VendorBillSpendReader } from "./infrastructure/adapters/vendor-bill-spend-reader";

/** Read-only bill links for other modules, without the rest of Purchasing. */
@Module({
  imports: [DataModule, IdentityModule, PlatformModule],
  providers: [
    PrismaVendorBillRepository,
    VendorBillSpendReader,
    {
      provide: VendorBillLinkAccess,
      useFactory: (
        bills: PrismaVendorBillRepository,
        permissions: GetWorkspacePermissionsUseCase,
        entitlements: TenantEntitlementService
      ) => new VendorBillLinkAccess(bills, permissions, entitlements),
      inject: [
        PrismaVendorBillRepository,
        GetWorkspacePermissionsUseCase,
        TenantEntitlementService,
      ],
    },
  ],
  exports: [VendorBillLinkAccess, VendorBillSpendReader],
})
export class VendorBillLinkModule {}
