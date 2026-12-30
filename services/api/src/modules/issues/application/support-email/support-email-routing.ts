import { randomBytes } from "node:crypto";
import {
  SUPPORT_EMAIL_DOMAIN,
  type SupportEmailSettings,
  type UpdateSupportEmailSettings,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import type {
  SupportEmailScope,
  SupportEmailSettingsRecord,
  SupportEmailStore,
} from "./support-email-store.port";
import { areAllowedSupportRecipients } from "../../domain/support-email-cc";

const addressPrefix = "support-";
const domainSuffix = `@${SUPPORT_EMAIL_DOMAIN}`;
const testSubjectPrefix = "Corely support setup test ";
const routeIdPattern = /^[0-9a-f]{32}$/;
const testDurationMs = 30 * 60_000;
const emptySettings: SupportEmailSettingsRecord = {
  enabled: false,
  routeId: null,
  revision: 0,
  lastSuccessfulTestAt: null,
  pendingTest: null,
};

type Actor = SupportEmailScope & { userId: string; tenantAdminRoleId?: string };

type Dependencies = {
  store: SupportEmailStore;
  unitOfWork: UnitOfWorkPort;
  audit: AuditPort;
  clock: ClockPort;
  available: boolean;
  authorizeAdmin: (actor: Actor, tx?: TransactionContext) => Promise<void>;
  appEnabled: (tenantId: string, tx?: TransactionContext) => Promise<boolean>;
  activeWorkspace: (scope: SupportEmailScope, tx?: TransactionContext) => Promise<boolean>;
  excludedReplyAddresses?: (scope: SupportEmailScope) => string[];
};

export class SupportEmailRouting {
  constructor(private readonly deps: Dependencies) {}

  async settings(ctx: UseCaseContext): Promise<SupportEmailSettings> {
    const actor = await this.requireAdmin(ctx);
    return this.toSettings((await this.deps.store.get(actor)) ?? emptySettings);
  }

  async update(ctx: UseCaseContext, input: UpdateSupportEmailSettings) {
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      const { action, expectedRevision } = input;
      const actor = await this.requireAdmin(ctx, tx);
      await this.deps.store.lock(actor, tx);
      const current = (await this.deps.store.get(actor, tx)) ?? emptySettings;
      if (current.revision !== expectedRevision) {
        throw new ConflictError("Support email settings changed. Refresh and try again.");
      }
      if (action === "set-default-cc") {
        if (
          !areAllowedSupportRecipients(
            input.defaultCc,
            this.deps.excludedReplyAddresses?.(actor) ?? []
          )
        ) {
          throw new ValidationError(
            "A copy recipient conflicts with a support email routing address"
          );
        }
        const next = { ...current, defaultCc: input.defaultCc, revision: current.revision + 1 };
        await this.deps.store.save(actor, next, tx);
        await this.audit(actor, action, next.revision, tx, actor.userId);
        return this.toSettings(next);
      }
      if (action !== "pause" && !this.deps.available) {
        throw new ConflictError("Support email receiving is unavailable");
      }
      if ((action === "enable" && current.enabled) || (action === "pause" && !current.enabled)) {
        return this.toSettings(current);
      }
      if ((action === "rotate" || action === "start-test") && !current.enabled) {
        throw new ConflictError("Enable support email before rotating or testing the address");
      }

      const next = { ...current, revision: current.revision + 1 };
      if (action === "pause") {
        next.enabled = false;
        next.pendingTest = null;
      }
      if (action === "enable") {
        next.enabled = true;
      }
      if (action === "rotate" || !next.routeId) {
        next.routeId = randomBytes(16).toString("hex");
        next.pendingTest = null;
        next.lastSuccessfulTestAt = null;
        await this.deps.store.register(actor, next.routeId, tx);
      }
      if (action === "start-test") {
        next.pendingTest = {
          subject: testSubjectPrefix + randomBytes(16).toString("hex"),
          expiresAt: new Date(this.deps.clock.now().getTime() + testDurationMs).toISOString(),
        };
      }
      await this.deps.store.save(actor, next, tx);
      await this.audit(actor, action, next.revision, tx, actor.userId);
      return this.toSettings(next);
    });
  }

  async replyDefaults(scope: SupportEmailScope, tx?: TransactionContext) {
    return (await this.deps.store.get(scope, tx))?.defaultCc ?? [];
  }

  /** Resolve only recipients from an authenticated provider event. */
  async resolveRecipients(
    recipients: readonly string[],
    tx?: TransactionContext
  ): Promise<SupportEmailScope | null> {
    const route = await this.resolveCurrent(recipients, tx);
    return route?.settings.enabled ? route.scope : null;
  }

  /** Delivery admission needs to distinguish temporary pause from an invalid destination. */
  async classifyDelivery(recipients: readonly string[], tx: TransactionContext) {
    const route = await this.resolveCurrent(recipients, tx);
    return route && { scope: route.scope, paused: !route.settings.enabled };
  }

  /** Accepted receipts retain scope across rotation. Processing still honors the current pause. */
  async canProcess(scope: SupportEmailScope, tx?: TransactionContext) {
    if (!this.deps.available) {
      return false;
    }
    if (tx) {
      await this.deps.store.lock(scope, tx);
    }
    const settings = await this.deps.store.get(scope, tx);
    return Boolean(
      settings?.enabled &&
      settings.routeId &&
      (await this.deps.activeWorkspace(scope, tx)) &&
      (await this.deps.appEnabled(scope.tenantId, tx))
    );
  }

  /** Reserved setup messages never become customer tickets, even on a replay or expired probe. */
  async handleSetupTest(recipients: readonly string[], subject?: string): Promise<boolean> {
    if (
      !subject?.startsWith(testSubjectPrefix) ||
      !routeIdPattern.test(subject.slice(testSubjectPrefix.length))
    ) {
      return false;
    }
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      const route = await this.resolveCurrent(recipients, tx);
      const now = this.deps.clock.now();
      if (
        !route?.settings.enabled ||
        route.settings.pendingTest?.subject !== subject ||
        Date.parse(route.settings.pendingTest.expiresAt) <= now.getTime()
      ) {
        return;
      }
      const next = {
        ...route.settings,
        lastSuccessfulTestAt: now.toISOString(),
        pendingTest: null,
        revision: route.settings.revision + 1,
      };
      await this.deps.store.save(route.scope, next, tx);
      await this.audit(route.scope, "test-received", next.revision, tx);
    });
    return true;
  }

  private async resolveCurrent(recipients: readonly string[], tx?: TransactionContext) {
    const localParts = new Set(
      recipients
        .map((address) => address.trim().toLowerCase())
        .filter((address) => address.endsWith(domainSuffix))
        .map((address) => address.slice(0, -domainSuffix.length))
    );
    const [local] = localParts;
    if (!this.deps.available || localParts.size !== 1 || !local?.startsWith(addressPrefix)) {
      return null;
    }
    const routeId = local.slice(addressPrefix.length);
    if (!routeIdPattern.test(routeId)) {
      return null;
    }
    const scope = await this.deps.store.locate(routeId, tx);
    if (!scope) {
      return null;
    }
    if (tx) {
      await this.deps.store.lock(scope, tx);
    }
    const settings = await this.deps.store.get(scope, tx);
    if (
      settings?.routeId !== routeId ||
      !(await this.deps.activeWorkspace(scope, tx)) ||
      !(await this.deps.appEnabled(scope.tenantId, tx))
    ) {
      return null;
    }
    return { scope, settings };
  }

  private async requireAdmin(ctx: UseCaseContext, tx?: TransactionContext): Promise<Actor> {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Workspace administrator required");
    }
    const actor = { tenantId, workspaceId, userId, tenantAdminRoleId };
    await this.deps.authorizeAdmin(actor, tx);
    if (!(await this.deps.appEnabled(tenantId, tx))) {
      throw new ForbiddenError("Helpdesk is not enabled for this workspace");
    }
    return actor;
  }

  private toSettings(settings: SupportEmailSettingsRecord): SupportEmailSettings {
    const { enabled, routeId, revision, lastSuccessfulTestAt, pendingTest } = settings;
    return {
      available: this.deps.available,
      enabled,
      address: enabled && routeId ? addressPrefix + routeId + domainSuffix : null,
      hasAddress: Boolean(routeId),
      revision,
      lastSuccessfulTestAt,
      pendingTest,
      defaultCc: settings.defaultCc ?? [],
    };
  }

  private audit(
    scope: SupportEmailScope,
    action: string,
    revision: number,
    tx: TransactionContext,
    userId?: string
  ) {
    return this.deps.audit.log(
      {
        tenantId: scope.tenantId,
        userId: userId ?? "system",
        action: `support-email.${action}`,
        entityType: "Workspace",
        entityId: scope.workspaceId,
        metadata: { workspaceId: scope.workspaceId, revision },
      },
      tx
    );
  }
}
