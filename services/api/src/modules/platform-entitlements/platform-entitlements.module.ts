import { TENANT_FEATURE_OVERRIDES } from "./application/tenant-feature-overrides.port";
import { PrismaTenantFeatureOverrides } from "./infrastructure/prisma-tenant-feature-overrides.adapter";
import { Module, forwardRef } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { TENANT_ENTITLEMENTS_READ_PORT_TOKEN } from "@corely/kernel";
import { IdentityModule } from "../identity/identity.module";
import { PlatformModule } from "../platform/platform.module";
import { BillingModule } from "../billing";
import { FeatureCatalogService } from "./application/feature-catalog.service";
import { TenantEntitlementsService } from "./application/tenant-entitlements.service";
import { TenantEntitlementsController } from "./http/tenant-entitlements.controller";
import { PlatformEntitlementGuard } from "./http/entitlement.guard";
import { TenantEntitlementsReadAdapter } from "./adapters/tenant-entitlements-read.adapter";
import {
  NEW_TENANT_SALES_APP_PROVISIONER,
  SIGNUP_APP_PROVISIONER,
} from "./signup-app-provisioner.port";

@Module({
  imports: [
    DataModule,
    forwardRef(() => PlatformModule),
    forwardRef(() => IdentityModule),
    forwardRef(() => BillingModule),
  ],
  controllers: [TenantEntitlementsController],
  providers: [
    { provide: TENANT_FEATURE_OVERRIDES, useClass: PrismaTenantFeatureOverrides },
    FeatureCatalogService,
    TenantEntitlementsService,
    PlatformEntitlementGuard,
    TenantEntitlementsReadAdapter,
    { provide: SIGNUP_APP_PROVISIONER, useExisting: TenantEntitlementsService },
    { provide: NEW_TENANT_SALES_APP_PROVISIONER, useExisting: TenantEntitlementsService },
    {
      provide: TENANT_ENTITLEMENTS_READ_PORT_TOKEN,
      useExisting: TenantEntitlementsReadAdapter,
    },
  ],
  exports: [
    TenantEntitlementsService,
    FeatureCatalogService,
    PlatformEntitlementGuard,
    TENANT_ENTITLEMENTS_READ_PORT_TOKEN,
    SIGNUP_APP_PROVISIONER,
    NEW_TENANT_SALES_APP_PROVISIONER,
  ],
})
export class PlatformEntitlementsModule {}
