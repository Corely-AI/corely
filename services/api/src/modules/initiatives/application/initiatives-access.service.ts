import { ForbiddenException, Injectable } from "@nestjs/common";
import { INITIATIVES_APP_ID, InitiativesPermissions, type Initiative } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { StaffOperationsLookup } from "../../people/public";
import { TenantEntitlementService } from "../../platform/public";
import { canReadInitiative } from "../domain/initiative";
import type { InitiativesScope } from "./ports/initiatives-repository.port";

export interface InitiativesAuthorization {
  scope: InitiativesScope;
  userId: string;
  canManage: boolean;
  canRead: (initiative: Initiative) => boolean;
}

/**
 * Server-side authorization: trusted tenant/workspace/user context, Initiatives and People enabled
 * for the tenant, and `initiatives.read`. `manage` additionally needs `initiatives.manage`.
 * Membership follows the signed-in person's active staff profile.
 */
@Injectable()
export class InitiativesAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly staff: StaffOperationsLookup
  ) {}

  async authorize(
    ctx: UseCaseContext,
    required: "read" | "manage",
    tx?: TransactionContext
  ): Promise<InitiativesAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (key: string) =>
      !permissions.denied?.includes(key) &&
      Boolean(permissions.allowAll || permissions.allowed?.includes(key));
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (![INITIATIVES_APP_ID, "people"].every((app) => entitlement.isAppEnabled(app))) {
      throw new ForbiddenException("Initiatives and People must be enabled for this workspace");
    }
    const canRead = can(InitiativesPermissions.read);
    const canManage = canRead && can(InitiativesPermissions.manage);
    if (!canRead || (required === "manage" && !canManage)) {
      throw new ForbiddenException("Initiatives permission required");
    }
    const scope = { tenantId, workspaceId };
    const self = canManage ? null : await this.staff.forAccount(scope, userId, tx);
    const reader = { canManage, staffId: self?.id ?? null };
    return {
      scope,
      userId,
      canManage,
      canRead: (initiative) => canReadInitiative(initiative, reader),
    };
  }
}
