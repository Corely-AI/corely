import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, type TransactionContext, type UseCaseContext } from "@corely/kernel";
import type { CrmImportDestination } from "@corely/contracts";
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
@Injectable()
export class CrmImportAccessService {
  constructor(
    private readonly permissions: GetEffectivePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: UserRepositoryPort
  ) {}
  async assert(ctx: UseCaseContext, destination?: CrmImportDestination, tx?: TransactionContext) {
    if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
      throw new ForbiddenError("An authenticated workspace is required");
    }
    // Job authority follows current memberships, never role IDs saved in a token or event payload.
    const actor = { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, userId: ctx.userId };
    const user = await this.users.findById(actor.userId, tx);
    if (!user?.isActive()) {
      throw new ForbiddenError("An active account is required for imports");
    }
    const result = await this.permissions.execute(actor, tx);
    const set = computeEffectivePermissionSet([
      ...(result.permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
      ...result.permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
      ...result.permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
    ]);
    const required = ["crm.imports.manage", "crm.deals.read"];
    if (destination) {
      required.push("crm.deals.manage");
      if (destination !== "LEADS") {
        required.push("party.customers.read");
      }
      if (destination === "PEOPLE" || destination === "COMPANIES") {
        required.push("party.customers.manage");
      }
    }
    if (
      required.some((key) => !hasPermission(set, key)) ||
      !(await this.entitlements.isAppEnabled(ctx.tenantId, "crm", tx))
    ) {
      throw new ForbiddenError("Current CRM import access is required");
    }
    return actor;
  }
}
