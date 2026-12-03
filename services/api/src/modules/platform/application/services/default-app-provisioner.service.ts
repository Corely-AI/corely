import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import { APP_REGISTRY_TOKEN, type AppRegistryPort } from "../ports/app-registry.port";
import {
  TENANT_APP_INSTALL_REPOSITORY_TOKEN,
  type TenantAppInstallRepositoryPort,
} from "../ports/tenant-app-install-repository.port";
import { WorkspaceTemplateService } from "./workspace-template.service";

@Injectable()
export class DefaultAppProvisioner {
  private readonly logger = new Logger(DefaultAppProvisioner.name);

  constructor(
    @Inject(APP_REGISTRY_TOKEN) private readonly registry: AppRegistryPort,
    @Inject(TENANT_APP_INSTALL_REPOSITORY_TOKEN)
    private readonly installs: TenantAppInstallRepositoryPort,
    private readonly template: WorkspaceTemplateService
  ) {}

  async reconcile(
    tenantId: string,
    userId: string,
    readEnablement: (tx: TransactionContext) => Promise<Readonly<Record<string, boolean>>>,
    connectedOnly: boolean,
    tx?: TransactionContext
  ): Promise<void> {
    const candidates = connectedOnly
      ? this.template.getConnectedCustomerApps()
      : this.template.getDefaultEnabledApps();
    const installed = new Set(
      (await this.installs.listByTenant(tenantId, tx)).map((row) => row.appId)
    );
    if (candidates.every((id) => !this.registry.get(id) || installed.has(id))) {
      return;
    }
    return this.installs.withTenantLock(
      tenantId,
      async (transaction) => {
        const enablement = await readEnablement(transaction);
        await this.installMissing(tenantId, userId, enablement, connectedOnly, transaction);
      },
      tx
    );
  }

  private async installMissing(
    tenantId: string,
    userId: string,
    enablement: Readonly<Record<string, boolean>>,
    connectedOnly: boolean,
    tx: TransactionContext
  ): Promise<void> {
    const connected = this.template.getConnectedCustomerApps();
    const candidates = connectedOnly ? connected : this.template.getDefaultEnabledApps();
    const current = new Map(
      (await this.installs.listByTenant(tenantId, tx)).map((install) => [install.appId, install])
    );

    for (const appId of candidates) {
      const manifest = this.registry.get(appId);
      if (!manifest || current.has(appId)) {
        continue;
      }

      // These included apps honor both administrative switches and their dependency chain.
      // Keep the historical installation policy for the rest of the baseline.
      if (connected.includes(appId)) {
        if (enablement[appId] !== true) {
          continue;
        }
        const blocked = manifest.dependencies.filter(
          (id) => enablement[id] !== true || !current.get(id)?.enabled
        );
        if (blocked.length) {
          this.logger.warn({ event: "default-app.dependency-blocked", tenantId, appId, blocked });
          continue;
        }
      }

      const install = await this.installs.insertIfMissing(
        {
          id: randomUUID(),
          tenantId,
          appId,
          enabled: true,
          installedVersion: manifest.version,
          enabledAt: new Date(),
          enabledByUserId: userId,
        },
        tx
      );
      current.set(appId, install);
    }
  }
}
