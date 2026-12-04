import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, type TransactionContext, type UseCaseContext } from "@corely/kernel";
import {
  USER_REPOSITORY_TOKEN,
  type UserRepositoryPort,
  GetEffectivePermissionsUseCase,
} from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../../shared/permissions/effective-permissions";

export type CrmJobActor = { tenantId: string; workspaceId: string; userId: string };

@Injectable()
export class CrmJobAccessService {
  constructor(
    private readonly permissions: GetEffectivePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: UserRepositoryPort
  ) {}

  async current(ctx: UseCaseContext, tx?: TransactionContext) {
    if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
      throw new ForbiddenError("An authenticated workspace is required");
    }
    const actor: CrmJobActor = {
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
    };
    const user = await this.users.findById(actor.userId, tx);
    if (!user?.isActive()) {
      throw new ForbiddenError("An active account is required");
    }
    const result = await this.permissions.execute(actor, tx);
    const permissions = computeEffectivePermissionSet([
      ...(result.permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
      ...result.permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
      ...result.permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
    ]);
    if (!(await this.entitlements.isAppEnabled(actor.tenantId, "crm", tx))) {
      throw new ForbiddenError("Current CRM access is required");
    }
    return { actor, permissions };
  }

  async assert(ctx: UseCaseContext, required: readonly string[], tx?: TransactionContext) {
    const { actor, permissions } = await this.current(ctx, tx);
    if (required.some((key) => !hasPermission(permissions, key))) {
      throw new ForbiddenError("Current CRM access is required");
    }
    return actor;
  }
}
