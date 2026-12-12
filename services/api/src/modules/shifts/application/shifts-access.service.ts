import { ForbiddenException, Injectable } from "@nestjs/common";
import {
  SHIFTS_APP_ID,
  ShiftsPermissions,
  type ShiftsAccess,
  type ShiftsPermission,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import type { ShiftsScope } from "./ports/shifts-repository.port";

export interface ShiftsAuthorization {
  scope: ShiftsScope;
  userId: string;
  can: (permission: ShiftsPermission) => boolean;
  access: ShiftsAccess;
}

type PermissionSet = { allowed?: string[]; denied?: string[]; allowAll?: boolean };
export function grantsPermission(permissions: PermissionSet, key: string): boolean {
  return (
    !permissions.denied?.includes(key) &&
    Boolean(permissions.allowAll || permissions.allowed?.includes(key))
  );
}

/**
 * Server-side Shifts authorization. Requires trusted tenant/workspace/user context, the Shifts
 * and People apps enabled for the tenant, and every requested permission. Menu visibility is
 * never relied upon.
 */
@Injectable()
export class ShiftsAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  /** Shifts depends on People, so both apps must be enabled for the tenant. */
  async isEnabled(tenantId: string, tx?: TransactionContext): Promise<boolean> {
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    return entitlement.isAppEnabled(SHIFTS_APP_ID) && entitlement.isAppEnabled("people");
  }

  async authorize(
    ctx: UseCaseContext,
    required: readonly ShiftsPermission[],
    tx?: TransactionContext
  ): Promise<ShiftsAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (permission: ShiftsPermission) => grantsPermission(permissions, permission);
    if (!(await this.isEnabled(tenantId, tx))) {
      throw new ForbiddenException("Shifts is not enabled for this workspace");
    }
    if (!required.every(can)) {
      throw new ForbiddenException("Shifts permission required");
    }
    return {
      scope: { tenantId, workspaceId },
      userId,
      can,
      access: {
        canManage: can(ShiftsPermissions.rosterRead) && can(ShiftsPermissions.rosterManage),
        canPublish: can(ShiftsPermissions.rosterRead) && can(ShiftsPermissions.rosterPublish),
      },
    };
  }
}

/** Permission sets used by roster endpoints. */
export const RosterPermissionSets = {
  read: [ShiftsPermissions.rosterRead],
  manage: [ShiftsPermissions.rosterRead, ShiftsPermissions.rosterManage],
  publish: [ShiftsPermissions.rosterRead, ShiftsPermissions.rosterPublish],
} as const satisfies Record<string, readonly ShiftsPermission[]>;
