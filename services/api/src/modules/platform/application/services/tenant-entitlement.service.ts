import { Inject, Injectable, Optional } from "@nestjs/common";
import { ForbiddenError, TENANT_ENTITLEMENTS_READ_PORT_TOKEN } from "@corely/kernel";
import type { TenantEntitlementsReadPort, TransactionContext } from "@corely/kernel";
import { TenantEntitlement } from "../../domain/entitlement.aggregate";
import { DefaultAppProvisioner } from "./default-app-provisioner.service";
import { APP_REGISTRY_TOKEN, type AppRegistryPort } from "../ports/app-registry.port";
import {
  TENANT_APP_INSTALL_REPOSITORY_TOKEN,
  type TenantAppInstallRepositoryPort,
} from "../ports/tenant-app-install-repository.port";

/**
 * Tenant Entitlement Service
 * Resolves and enforces tenant-level entitlements based on enabled apps
 */
@Injectable()
export class TenantEntitlementService {
  constructor(
    @Inject(TENANT_APP_INSTALL_REPOSITORY_TOKEN)
    private readonly appInstallRepo: TenantAppInstallRepositoryPort,
    @Inject(APP_REGISTRY_TOKEN)
    private readonly appRegistry: AppRegistryPort,
    @Inject(TENANT_ENTITLEMENTS_READ_PORT_TOKEN)
    private readonly entitlementsReadPort: TenantEntitlementsReadPort,
    @Optional() private readonly provisioner?: DefaultAppProvisioner
  ) {}

  /**
   * Get tenant entitlement (enabled apps + capabilities)
   */
  async getTenantEntitlement(
    tenantId: string,
    tx?: TransactionContext
  ): Promise<TenantEntitlement> {
    const installs = await this.appInstallRepo.listEnabledByTenant(tenantId, tx);

    // Fetch effective enablement from platform-entitlements (includes overrides)
    const enablementMap = await this.entitlementsReadPort.getAppEnablementMap(tenantId, tx);

    // Filter installs: Must be installed AND enabled in configuration
    const enabledAppIds = installs
      .map((i) => i.appId)
      .filter((appId) => enablementMap[appId] === true);

    const effective = enabledAppIds.filter(
      (id) =>
        id !== "crm" ||
        this.appRegistry.get(id)?.dependencies.every((dep) => enabledAppIds.includes(dep))
    );
    return TenantEntitlement.fromEnabledApps(tenantId, effective, this.appRegistry);
  }

  async reconcileDefaults(
    tenantId: string,
    userId: string,
    customersOnly: boolean,
    transaction?: TransactionContext
  ): Promise<void> {
    if (!this.provisioner) {
      return;
    }
    await this.provisioner.reconcile(
      tenantId,
      userId,
      (tx) => this.entitlementsReadPort.getAppEnablementMap(tenantId, tx),
      customersOnly,
      transaction
    );
  }

  /**
   * Assert that an app is enabled for a tenant
   * @throws ForbiddenError if app is not enabled
   */
  async assertAppEnabled(tenantId: string, appId: string): Promise<void> {
    const entitlement = await this.getTenantEntitlement(tenantId);
    if (!entitlement.isAppEnabled(appId)) {
      throw new ForbiddenError(`App "${appId}" is not enabled for this tenant`, {
        code: "Platform:AppNotEnabled",
      });
    }
  }

  /**
   * Assert that tenant has a capability
   * @throws ForbiddenError if capability is not available
   */
  async assertCapability(tenantId: string, capability: string): Promise<void> {
    const entitlement = await this.getTenantEntitlement(tenantId);
    if (!entitlement.hasCapability(capability)) {
      throw new ForbiddenError(`Capability "${capability}" is not available for this tenant`, {
        code: "Platform:CapabilityNotAvailable",
      });
    }
  }

  /**
   * Check if an app is enabled (without throwing)
   */
  async isAppEnabled(tenantId: string, appId: string, tx?: TransactionContext): Promise<boolean> {
    const entitlement = await this.getTenantEntitlement(tenantId, tx);
    return entitlement.isAppEnabled(appId);
  }

  /**
   * Check if tenant has a capability (without throwing)
   */
  async hasCapability(tenantId: string, capability: string): Promise<boolean> {
    const entitlement = await this.getTenantEntitlement(tenantId);
    return entitlement.hasCapability(capability);
  }
}
