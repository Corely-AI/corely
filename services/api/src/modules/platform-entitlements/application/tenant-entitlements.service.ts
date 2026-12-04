import { Injectable, Inject, ConflictException, NotFoundException, Optional } from "@nestjs/common";
import { AUDIT_PORT, type AuditPort, type TransactionContext } from "@corely/kernel";
import {
  EnableAppUseCase,
  TENANT_APP_INSTALL_REPOSITORY_TOKEN,
  type TenantAppInstallRepositoryPort,
} from "../../platform/public";
import { PrismaService, getPrismaClient } from "@corely/data";
import { FeatureCatalogService } from "./feature-catalog.service";
import {
  type FeatureSource,
  ResolvedAppEntitlement,
  ResolvedFeatureValue,
  TenantEntitlements,
} from "../domain/entitlement.types";
import { BILLING_ACCESS_PORT, type BillingAccessPort } from "../../billing/public";
import type {
  NewTenantSalesAppProvisioner,
  SignupAppProvisioner,
} from "../signup-app-provisioner.port";

const signupApps = ["invoices", "expenses", "booking", "sign"] as const;

@Injectable()
export class TenantEntitlementsService
  implements SignupAppProvisioner, NewTenantSalesAppProvisioner
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly featureCatalog: FeatureCatalogService,
    private readonly enableApp: EnableAppUseCase,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Optional()
    @Inject(BILLING_ACCESS_PORT)
    private readonly billingAccess?: BillingAccessPort,
    @Optional()
    @Inject(TENANT_APP_INSTALL_REPOSITORY_TOKEN)
    private readonly installs?: TenantAppInstallRepositoryPort
  ) {}

  async getEntitlements(tenantId: string, tx?: TransactionContext): Promise<TenantEntitlements> {
    // Enablement is authorization state. A cache local to one API instance cannot
    // observe a host's disable command handled by another instance.
    return this.computeEntitlements(tenantId, tx);
  }

  private async computeEntitlements(
    tenantId: string,
    tx?: TransactionContext
  ): Promise<TenantEntitlements> {
    // 1. Fetch overrides

    const overrides = await getPrismaClient(this.prisma, tx).tenantFeatureOverride.findMany({
      where: { tenantId },
    });
    const overrideMap = new Map<string, unknown>(
      overrides.map((o) => [o.featureKey, JSON.parse(o.valueJson)])
    );

    const planFeatures = this.billingAccess
      ? tx
        ? await this.billingAccess.getAllPlanFeatureValues(tenantId, tx)
        : await this.billingAccess.getAllPlanFeatureValues(tenantId).catch(() => ({}))
      : {};

    // 2. Resolve Features
    const allFeatures = this.featureCatalog.getAllFeatures();
    const resolvedFeatures: ResolvedFeatureValue[] = [];

    for (const feat of allFeatures) {
      let value = feat.defaultValue;
      let source: FeatureSource = "default";

      if (Object.prototype.hasOwnProperty.call(planFeatures, feat.key)) {
        value = planFeatures[feat.key];
        source = "plan";
      }

      if (overrideMap.has(feat.key)) {
        value = overrideMap.get(feat.key);
        source = "tenantOverride";
      }

      resolvedFeatures.push({ key: feat.key, value, source });
    }

    // 3. Resolve Apps
    const allApps = this.featureCatalog.getAllAppEntitlements();
    const resolvedApps: ResolvedAppEntitlement[] = [];

    // Helper to get feature value
    const getFeatureValue = (key: string) => resolvedFeatures.find((f) => f.key === key)?.value;

    for (const app of allApps) {
      const enabledVal = getFeatureValue(app.enabledFeatureKey);
      const isEnabled = enabledVal === true;
      const source =
        resolvedFeatures.find((f) => f.key === app.enabledFeatureKey)?.source || "default";

      resolvedApps.push({
        appId: app.appId,
        enabled: isEnabled,
        source,
        dependencies: app.dependencies,
      });
    }

    return {
      apps: resolvedApps,
      features: resolvedFeatures,
      generatedAt: new Date().toISOString(),
    };
  }

  async updateAppEnablement(
    tenantId: string,
    appId: string,
    enabled: boolean,
    userId: string,
    cascade: boolean = false,
    expectedDependents?: readonly string[]
  ): Promise<void> {
    const appEntitlement = this.featureCatalog.getAppEntitlementDefinition(appId);
    if (!appEntitlement) {
      throw new NotFoundException(`App ${appId} not found`);
    }

    await this.withAppAccessLock(tenantId, async (context) => {
      const dependents = enabled ? [] : await this.findDependents(tenantId, appId, context);
      if (dependents.length && !cascade) {
        throw new ConflictException({
          message: `Cannot disable ${appId} while dependent apps are enabled: ${dependents.join(", ")}`,
          dependents,
        });
      }
      if (!enabled && cascade && expectedDependents !== undefined) {
        const approved = new Set(expectedDependents);
        if (dependents.some((id) => !approved.has(id))) {
          throw new ConflictException({
            message: "Dependent apps changed. Review the updated list before disabling.",
            dependents,
            approvalChanged: true,
          });
        }
      }
      if (appId === "parties" && dependents.length) {
        throw new ConflictException({
          message: `Disable dependent apps before disabling Customers: ${dependents.join(", ")}`,
          dependents,
        });
      }
      const affected = enabled ? this.resolveDependencies(appId) : [appId, ...dependents];
      if (enabled) {
        // Platform owns install records, dependency validation and the enabled audit.
        await this.enableApp.execute({ tenantId, appId, actorUserId: userId }, context);
      }
      await this.writeAppEnablement(tenantId, affected, enabled, userId, context);
      if (!enabled) {
        await this.audit.log(
          {
            tenantId,
            userId,
            action: "platform.app.disabled",
            entityType: "App",
            entityId: appId,
            metadata: { disabledDependents: dependents },
          },
          context
        );
      }
    });
  }

  async provisionSignupApps(
    tenantId: string,
    userId: string,
    tx: TransactionContext
  ): Promise<void> {
    const affected = new Set<string>();
    for (const appId of signupApps) {
      await this.enableApp.execute({ tenantId, appId, actorUserId: userId }, tx);
      for (const id of this.resolveDependencies(appId)) {
        affected.add(id);
      }
    }
    await this.writeAppEnablement(tenantId, affected, true, userId, tx);
    await this.provisionNewTenantSalesApps(tenantId, userId, tx);
  }

  async provisionNewTenantSalesApps(
    tenantId: string,
    userId: string,
    tx: TransactionContext
  ): Promise<void> {
    // The CRM dependency installs Customers first. The entitlement override applies only
    // to the organization being created, so existing tenants keep their CRM access policy.
    await this.enableApp.execute({ tenantId, appId: "crm", actorUserId: userId }, tx);
    await this.writeAppEnablement(tenantId, ["crm"], true, userId, tx);
  }

  private async writeAppEnablement(
    tenantId: string,
    appIds: Iterable<string>,
    enabled: boolean,
    userId: string,
    tx: TransactionContext
  ): Promise<void> {
    const prisma = getPrismaClient(this.prisma, tx);
    const value = { valueJson: JSON.stringify(enabled), updatedBy: userId };
    for (const appId of appIds) {
      const definition = this.featureCatalog.getAppEntitlementDefinition(appId);
      if (!definition) {
        throw new NotFoundException(`App ${appId} not found`);
      }
      const featureKey = definition.enabledFeatureKey;
      await prisma.tenantFeatureOverride.upsert({
        where: { tenantId_featureKey: { tenantId, featureKey } },
        create: { tenantId, featureKey, ...value },
        update: value,
      });
    }
  }

  async updateFeatures(
    tenantId: string,
    updates: { key: string; value: unknown }[],
    userId: string
  ): Promise<void> {
    // Validate
    for (const update of updates) {
      const def = this.featureCatalog.getFeatureDefinition(update.key);
      if (!def) {
        throw new NotFoundException(`Feature ${update.key} not found`);
      }
      // Basic type check
      // TODO: Detailed validation
    }

    await this.withAppAccessLock(tenantId, async (context) => {
      const tx = getPrismaClient(this.prisma, context);
      const customersKey =
        this.featureCatalog.getAppEntitlementDefinition("parties")?.enabledFeatureKey;
      if (updates.some(({ key, value }) => key === customersKey && value !== true)) {
        const dependents = await this.findDependents(tenantId, "parties", context);
        if (dependents.length) {
          throw new ConflictException({
            message: `Disable dependent apps before disabling Customers: ${dependents.join(", ")}`,
            dependents,
          });
        }
      }
      for (const update of updates) {
        await tx.tenantFeatureOverride.upsert({
          where: { tenantId_featureKey: { tenantId, featureKey: update.key } },
          create: {
            tenantId,
            featureKey: update.key,
            valueJson: JSON.stringify(update.value),
            updatedBy: userId,
          },
          update: { valueJson: JSON.stringify(update.value), updatedBy: userId },
        });
      }
    });
  }

  async resetFeature(tenantId: string, featureKey: string): Promise<void> {
    await this.withAppAccessLock(tenantId, async (tx) => {
      await getPrismaClient(this.prisma, tx).tenantFeatureOverride.deleteMany({
        where: { tenantId, featureKey },
      });
    });
  }

  private withAppAccessLock<T>(
    tenantId: string,
    action: (tx: TransactionContext) => Promise<T>
  ): Promise<T> {
    return this.installs
      ? this.installs.withTenantLock(tenantId, action)
      : this.prisma.$transaction((tx) => action(tx as unknown as TransactionContext), {
          isolationLevel: "Serializable",
        });
  }

  private resolveDependencies(appId: string, visited = new Set<string>()): string[] {
    if (visited.has(appId)) {
      return [];
    }
    visited.add(appId);

    const def = this.featureCatalog.getAppEntitlementDefinition(appId);
    if (!def) {
      return [appId];
    }

    let deps = [appId];
    for (const dep of def.dependencies) {
      deps = [...deps, ...this.resolveDependencies(dep, visited)];
    }
    return deps;
  }

  private async findDependents(
    tenantId: string,
    appId: string,
    tx?: TransactionContext
  ): Promise<string[]> {
    const entitlements = await this.getEntitlements(tenantId, tx);
    const installed =
      appId === "parties" && this.installs
        ? new Set((await this.installs.listEnabledByTenant(tenantId, tx)).map((row) => row.appId))
        : undefined;
    const enabledApps = entitlements.apps.filter(
      (a) => a.enabled && (!installed || installed.has(a.appId))
    );

    const dependents: string[] = [];
    for (const app of enabledApps) {
      if (app.appId === appId) {
        continue;
      }
      // Check if app depends on appId (direct or indirect)
      // This requires checking the dependency graph.
      // Simplified: check direct dependencies from manifest
      const def = this.featureCatalog.getAppEntitlementDefinition(app.appId);
      if (def && this.dependsOn(def.appId, appId)) {
        dependents.push(app.appId);
      }
    }
    return dependents;
  }

  private dependsOn(sourceAppId: string, targetAppId: string): boolean {
    const def = this.featureCatalog.getAppEntitlementDefinition(sourceAppId);
    if (!def) {
      return false;
    }
    if (def.dependencies.includes(targetAppId)) {
      return true;
    }
    // Recursive check
    for (const dep of def.dependencies) {
      if (this.dependsOn(dep, targetAppId)) {
        return true;
      }
    }
    return false;
  }
}
