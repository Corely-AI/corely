import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from "@nestjs/common";
import {
  CustomerSupportPermissions,
  CustomerSupportSettingsSchema,
  SUPPORT_RESPONSE_TARGET_DEFAULT_HOURS,
  type CustomerSupportSettings,
  type EffectivePermissionsResponse,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import type { SupportScope } from "../ports/support-ticket-repository.port";
import { SupportAccessService } from "./support-access.service";
import { CustomerSupportNoticeSchedule } from "./customer-support-notice-schedule";

const keyFor = (scope: SupportScope) => ({
  tenantId: scope.tenantId,
  moduleId: "issues",
  scope: `workspace:${scope.workspaceId}:helpdesk`,
  key: "customer-settings",
});

const hasGrant = (permissions: EffectivePermissionsResponse["permissions"], key: string) =>
  !permissions.denied?.includes(key) &&
  Boolean(permissions.allowAll || permissions.allowed?.includes(key));

@Injectable()
export class CustomerSupportAccessService {
  constructor(
    private readonly itAccess: SupportAccessService,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Optional() private readonly noticeSchedule?: CustomerSupportNoticeSchedule
  ) {}

  async readSettings(
    scope: SupportScope,
    tx?: TransactionContext
  ): Promise<CustomerSupportSettings> {
    const stored = CustomerSupportSettingsSchema.safeParse(
      (await this.kv.get(keyFor(scope), tx))?.value
    );
    return stored.success
      ? stored.data
      : {
          enabled: false,
          responseTargetHours: SUPPORT_RESPONSE_TARGET_DEFAULT_HOURS,
          reviewerUserIds: [],
        };
  }

  /** For trusted receiving channels. The customer queue switch is workspace-specific. */
  async isEnabled(scope: SupportScope, tx?: TransactionContext) {
    return (
      (await this.itAccess.isEnabled(scope.tenantId, tx)) &&
      (await this.readSettings(scope, tx)).enabled
    );
  }

  async access(ctx: UseCaseContext) {
    const principal = await this.principal(ctx);
    const [enabled, { permissions }] = await Promise.all([
      this.isEnabled(principal),
      this.permissions.execute(ctx),
    ]);
    return {
      enabled,
      canManage: enabled && hasGrant(permissions, CustomerSupportPermissions.manage),
      canConfigure: principal.canConfigure,
    };
  }

  async requireOperator(ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (
      !tenantId ||
      !workspaceId ||
      !userId ||
      !(await this.isEnabled({ tenantId, workspaceId }, tx))
    ) {
      throw new ForbiddenException("Customer support is disabled in this workspace");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    if (!hasGrant(permissions, CustomerSupportPermissions.manage)) {
      throw new ForbiddenException("Customer support queue permission required");
    }
    return {
      scope: { tenantId, workspaceId, kind: "CUSTOMER" as const },
      userId,
      canManage: true,
      canReadOwn: false,
      canSubmit: false,
    };
  }

  async canWorkQueue(scope: SupportScope, userId: string, tx?: TransactionContext) {
    try {
      await this.requireOperator({ ...scope, userId }, tx);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  async canReview(scope: SupportScope, userId: string, tx?: TransactionContext) {
    if (!(await this.isEnabled(scope, tx))) {
      return false;
    }
    const settings = await this.readSettings(scope, tx);
    return settings.reviewerUserIds.includes(userId) && this.reviewerHasGrants(scope, userId, tx);
  }

  async settings(ctx: UseCaseContext) {
    return this.readSettings(await this.requireSettingsAdmin(ctx));
  }

  async requireSettingsAdmin(ctx: UseCaseContext, tx?: TransactionContext) {
    const principal = await this.principal(ctx, tx);
    if (!principal.canConfigure) {
      throw new ForbiddenException("Workspace administrator required");
    }
    return principal;
  }

  async eligibleReviewers(scope: SupportScope, tx?: TransactionContext) {
    const config = await this.readSettings(scope, tx);
    return this.eligibleIds(scope, config.reviewerUserIds, tx);
  }

  private async eligibleIds(scope: SupportScope, reviewerIds: string[], tx?: TransactionContext) {
    const eligibility = await Promise.all(
      reviewerIds.map((id) => this.reviewerHasGrants(scope, id, tx))
    );
    return reviewerIds.filter((_, position) => eligibility[position]);
  }

  async notificationHealth(ctx: UseCaseContext) {
    const principal = await this.principal(ctx);
    if (!principal.canConfigure) {
      throw new ForbiddenException("Workspace administrator required");
    }
    const settings = await this.readSettings(principal);
    const users = await this.eligibleIds(principal, settings.reviewerUserIds);
    return {
      eligibleReviewers: users.length,
      unavailableReviewers: settings.reviewerUserIds.length - users.length,
    };
  }

  async updateSettings(raw: unknown, ctx: UseCaseContext) {
    const result = CustomerSupportSettingsSchema.safeParse(raw);
    if (!result.success) {
      throw new BadRequestException("Check the response target and reviewers");
    }
    const settings = { ...result.data, reviewerUserIds: [...new Set(result.data.reviewerUserIds)] };
    return this.uow.withinTransaction(async (tx) => {
      const principal = await this.principal(ctx, tx);
      if (!principal.canConfigure) {
        throw new ForbiddenException("Workspace administrator required");
      }
      await this.noticeSchedule?.lock(principal, tx);
      const current = await this.readSettings(principal, tx);
      for (const reviewerId of settings.reviewerUserIds) {
        if (
          !current.reviewerUserIds.includes(reviewerId) &&
          !(await this.reviewerHasGrants(principal, reviewerId, tx))
        ) {
          throw new BadRequestException(
            "Each reviewer needs both customer support grants in this workspace"
          );
        }
      }
      const proposalsEnabled = settings.replyProposalsEnabled ?? current.replyProposalsEnabled;
      const notifications = settings.notifications ?? current.notifications;
      const websiteChatEnabled = settings.websiteChatEnabled ?? current.websiteChatEnabled;
      const websiteChatSiteId =
        settings.websiteChatSiteId === undefined
          ? current.websiteChatSiteId
          : settings.websiteChatSiteId;
      if (websiteChatEnabled && !websiteChatSiteId) {
        throw new BadRequestException("Select the website for this workspace's support chat");
      }
      const saved = {
        ...settings,
        ...(websiteChatEnabled === undefined ? {} : { websiteChatEnabled }),
        ...(websiteChatSiteId === undefined ? {} : { websiteChatSiteId }),
        ...(proposalsEnabled === undefined ? {} : { replyProposalsEnabled: proposalsEnabled }),
        ...(notifications === undefined ? {} : { notifications }),
      };
      await this.kv.set({ ...keyFor(principal), value: saved }, tx);
      if (notifications?.enabled && settings.enabled) {
        const resumed = !current.enabled || !current.notifications?.enabled;
        const addedReviewers = settings.reviewerUserIds.filter(
          (id) => !current.reviewerUserIds.includes(id)
        );
        await this.noticeSchedule?.retireRevoked(
          principal,
          await this.eligibleIds(principal, settings.reviewerUserIds, tx),
          tx
        );
        if (resumed || addedReviewers.length) {
          await this.noticeSchedule?.beginBackfill(principal, resumed, addedReviewers, tx);
        }
      }
      if (
        notifications &&
        (settings.enabled !== current.enabled ||
          JSON.stringify(notifications) !== JSON.stringify(current.notifications))
      ) {
        await this.noticeSchedule?.configure(
          principal,
          settings.enabled ? notifications : undefined,
          tx
        );
      }
      await this.audit.log(
        {
          tenantId: principal.tenantId,
          userId: principal.userId,
          action: "helpdesk.customer.settings.updated",
          entityType: "Workspace",
          entityId: principal.workspaceId,
          metadata: saved,
        },
        tx
      );
      return saved;
    });
  }

  private async principal(ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId || !(await this.itAccess.isEnabled(tenantId, tx))) {
      throw new ForbiddenException("Helpdesk is disabled in this workspace");
    }
    const workspace = await this.workspaces.execute(
      { tenantId, workspaceId, userId, tenantAdminRoleId },
      tx
    );
    return { tenantId, workspaceId, userId, canConfigure: Boolean(workspace.canManage) };
  }

  private async reviewerHasGrants(scope: SupportScope, userId: string, tx?: TransactionContext) {
    try {
      const { permissions } = await this.permissions.execute({ ...scope, userId }, tx);
      return (
        hasGrant(permissions, CustomerSupportPermissions.manage) &&
        hasGrant(permissions, CustomerSupportPermissions.review)
      );
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }
}
