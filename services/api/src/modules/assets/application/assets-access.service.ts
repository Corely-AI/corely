import { ForbiddenException, Injectable } from "@nestjs/common";
import {
  ASSETS_APP_ID,
  AssetsPermissions,
  type AssetsPermission,
  type EquipmentAccess,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import type { AssetsScope } from "./ports/assets-repository.port";

export interface AssetsAuthorization {
  scope: AssetsScope;
  userId: string;
  can: (permission: AssetsPermission) => boolean;
  access: EquipmentAccess;
}

/** Custody names staff members, so it also needs the People app. */
const peopleBacked: readonly AssetsPermission[] = [
  AssetsPermissions.custodyRead,
  AssetsPermissions.custodyManage,
  AssetsPermissions.selfRead,
];

type PermissionSet = { allowed?: string[]; denied?: string[]; allowAll?: boolean };
function grantsPermission(permissions: PermissionSet, key: string): boolean {
  return (
    !permissions.denied?.includes(key) &&
    Boolean(permissions.allowAll || permissions.allowed?.includes(key))
  );
}

/**
 * Server-side Assets authorization. Requires trusted tenant/workspace/user context, the Assets
 * app enabled for the tenant, and every requested permission. Menu visibility is never relied
 * upon.
 */
@Injectable()
export class AssetsAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  async isEnabled(tenantId: string, tx?: TransactionContext): Promise<boolean> {
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    return entitlement.isAppEnabled(ASSETS_APP_ID);
  }

  async authorize(
    ctx: UseCaseContext,
    required: readonly AssetsPermission[],
    tx?: TransactionContext
  ): Promise<AssetsAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (permission: AssetsPermission) => grantsPermission(permissions, permission);
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (!entitlement.isAppEnabled(ASSETS_APP_ID)) {
      throw new ForbiddenException("Assets is not enabled for this workspace");
    }
    const people = entitlement.isAppEnabled("people");
    if (!people && required.some((permission) => peopleBacked.includes(permission))) {
      throw new ForbiddenException("Equipment custody needs the People app");
    }
    if (!required.every(can)) {
      throw new ForbiddenException("Assets permission required");
    }
    return {
      scope: { tenantId, workspaceId },
      userId,
      can,
      access: {
        canManage: can(AssetsPermissions.equipmentRead) && can(AssetsPermissions.equipmentManage),
        canReadCustody: people && CustodyPermissionSets.read.every(can),
        canManageCustody: people && CustodyPermissionSets.manage.every(can),
      },
    };
  }
}

/** Permission sets used by equipment endpoints. */
export const EquipmentPermissionSets = {
  read: [AssetsPermissions.equipmentRead],
  manage: [AssetsPermissions.equipmentRead, AssetsPermissions.equipmentManage],
} as const satisfies Record<string, readonly AssetsPermission[]>;

/** Permission sets used by custody endpoints. */
export const CustodyPermissionSets = {
  read: [AssetsPermissions.equipmentRead, AssetsPermissions.custodyRead],
  manage: [
    AssetsPermissions.equipmentRead,
    AssetsPermissions.custodyRead,
    AssetsPermissions.custodyManage,
  ],
  /** The signed-in person's own items; no register or overview access needed. */
  self: [AssetsPermissions.selfRead],
} as const satisfies Record<string, readonly AssetsPermission[]>;
