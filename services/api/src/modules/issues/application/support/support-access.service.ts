import { ForbiddenException, Injectable } from "@nestjs/common";
import { HELPDESK_APP_ID, HelpdeskPermissions } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import type { SupportScope } from "../ports/support-ticket-repository.port";

export interface SupportAuthorization {
  scope: SupportScope;
  userId: string;
  /** May read and follow up tickets the user submitted. */
  canReadOwn: boolean;
  canSubmit: boolean;
  /** May work the whole queue, including internal notes. */
  canManage: boolean;
}

type PermissionSet = { allowed?: string[]; denied?: string[]; allowAll?: boolean };
const grants = (permissions: PermissionSet, key: string) =>
  !permissions.denied?.includes(key) &&
  Boolean(permissions.allowAll || permissions.allowed?.includes(key));

/**
 * Server-side Helpdesk authorization. Tenant, workspace and user come only from the trusted
 * request context. Permissions are re-read on every request, so a revoked grant stops access on
 * the next call. Menu visibility is never relied upon.
 */
@Injectable()
export class SupportAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  async isEnabled(tenantId: string, tx?: TransactionContext): Promise<boolean> {
    return (await this.entitlements.getTenantEntitlement(tenantId, tx)).isAppEnabled(
      HELPDESK_APP_ID
    );
  }

  async authorize(ctx: UseCaseContext, tx?: TransactionContext): Promise<SupportAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    if (!(await this.isEnabled(tenantId, tx))) {
      throw new ForbiddenException("Helpdesk is not enabled for this workspace");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const canManage = grants(permissions, HelpdeskPermissions.queueManage);
    const canReadOwn = grants(permissions, HelpdeskPermissions.ownRead);
    if (!canManage && !canReadOwn) {
      throw new ForbiddenException("Helpdesk permission required");
    }
    return {
      scope: { tenantId, workspaceId },
      userId,
      canReadOwn,
      canSubmit: canReadOwn && grants(permissions, HelpdeskPermissions.ownSubmit),
      canManage,
    };
  }

  async requireManage(ctx: UseCaseContext, tx?: TransactionContext) {
    const auth = await this.authorize(ctx, tx);
    if (!auth.canManage) {
      throw new ForbiddenException("Support queue permission required");
    }
    return auth;
  }

  /** True when the given user may currently work the queue in this workspace. */
  async canWorkQueue(scope: SupportScope, userId: string, tx?: TransactionContext) {
    try {
      return (await this.authorize({ ...scope, userId }, tx)).canManage;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  /** True when the given user may currently read their own tickets in this workspace. */
  async canFollowOwn(scope: SupportScope, userId: string, tx?: TransactionContext) {
    try {
      return (await this.authorize({ ...scope, userId }, tx)).canReadOwn;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }
}
