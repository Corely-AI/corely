import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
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
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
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
    const principal = await this.principal(ctx);
    if (!principal.canConfigure) {
      throw new ForbiddenException("Workspace administrator required");
    }
    return this.readSettings(principal);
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
      const current = await this.readSettings(principal, tx);
      for (const reviewerId of settings.reviewerUserIds) {
        if (
          (settings.enabled || !current.reviewerUserIds.includes(reviewerId)) &&
          !(await this.reviewerHasGrants(principal, reviewerId, tx))
        ) {
          throw new BadRequestException(
            "Each reviewer needs both customer support grants in this workspace"
          );
        }
      }
      const proposalsEnabled = settings.replyProposalsEnabled ?? current.replyProposalsEnabled;
      const saved = {
        ...settings,
        ...(proposalsEnabled === undefined ? {} : { replyProposalsEnabled: proposalsEnabled }),
      };
      await this.kv.set({ ...keyFor(principal), value: saved }, tx);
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
