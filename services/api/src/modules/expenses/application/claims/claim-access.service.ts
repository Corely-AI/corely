import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import type { ClaimScope } from "./claim-repository.port";

export interface ClaimAuthorization {
  scope: ClaimScope;
  userId: string;
  can: (key: string) => boolean;
  /** The tenant uses Corely's AI features. */
  assistantEnabled: boolean;
}

/**
 * Backend authorization shared by every claim use case: workspace membership, the Expenses and
 * People apps and a claim permission. Commands check again inside their transaction.
 */
@Injectable()
export class ClaimAccessService {
  constructor(
    @Inject(GetWorkspacePermissionsUseCase)
    private readonly permissions: Pick<GetWorkspacePermissionsUseCase, "execute">,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "getTenantEntitlement">
  ) {}

  async authorize(ctx: UseCaseContext, tx?: TransactionContext): Promise<ClaimAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (key: string) =>
      !permissions.denied?.includes(key) &&
      Boolean(permissions.allowAll || permissions.allowed?.includes(key));
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (
      !Object.values(EXPENSE_CLAIM_PERMISSIONS).some(can) ||
      !entitlement.isAppEnabled("expenses") ||
      !entitlement.isAppEnabled("people")
    ) {
      throw new ForbiddenException("Expense claims access denied");
    }
    return {
      scope: { tenantId, workspaceId },
      userId,
      can,
      assistantEnabled: entitlement.isAppEnabled("ai-copilot"),
    };
  }

  /** Whether this person may review claims in the workspace right now. */
  async canReview(scope: ClaimScope, userId: string, tx?: TransactionContext) {
    try {
      const auth = await this.authorize({ ...scope, userId }, tx);
      return auth.can(EXPENSE_CLAIM_PERMISSIONS.review);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  async require(ctx: UseCaseContext, permission: string, tx?: TransactionContext) {
    const auth = await this.authorize(ctx, tx);
    if (!auth.can(permission)) {
      throw new ForbiddenException("Expense claims access denied");
    }
    return auth;
  }
}
