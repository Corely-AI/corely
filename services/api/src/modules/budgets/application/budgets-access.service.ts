import { ForbiddenException, Injectable } from "@nestjs/common";
import { BudgetPermissions } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";

@Injectable()
export class BudgetsAccessService {
  constructor(
    private readonly workspacePermissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  async authorize(ctx: UseCaseContext, tx?: TransactionContext) {
    const { workspaceId, tenantId, userId } = ctx;
    if (!workspaceId || !tenantId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.workspacePermissions.execute(ctx, tx);
    const can = (key: string) =>
      !permissions.denied?.includes(key) &&
      Boolean(permissions.allowAll || permissions.allowed?.includes(key));
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (!entitlement.isAppEnabled("budgets") || !can(BudgetPermissions.read)) {
      throw new ForbiddenException("Budget access required");
    }
    return {
      tenantId,
      workspaceId,
      userId,
      canManage: can(BudgetPermissions.manage),
      canPublish: can(BudgetPermissions.publish),
    };
  }
}
