import { ForbiddenException, Injectable } from "@nestjs/common";
import {
  LEARNING_APP_ID,
  LearningPermissions,
  type LearningPermission,
  type TrainingPathAccess,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import type { LearningScope } from "./ports/learning-repository.port";

export interface LearningAuthorization {
  scope: LearningScope;
  userId: string;
  can: (permission: LearningPermission) => boolean;
  access: TrainingPathAccess;
}

type PermissionSet = { allowed?: string[]; denied?: string[]; allowAll?: boolean };
function grantsPermission(permissions: PermissionSet, key: string): boolean {
  return (
    !permissions.denied?.includes(key) &&
    Boolean(permissions.allowAll || permissions.allowed?.includes(key))
  );
}

/**
 * Server-side Learning authorization. Requires trusted tenant/workspace/user context, the
 * Learning app enabled for the tenant, and every requested permission. Menu visibility is never
 * relied upon.
 */
@Injectable()
export class LearningAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  async authorize(
    ctx: UseCaseContext,
    required: readonly LearningPermission[],
    tx?: TransactionContext
  ): Promise<LearningAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (permission: LearningPermission) => grantsPermission(permissions, permission);
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (!entitlement.isAppEnabled(LEARNING_APP_ID)) {
      throw new ForbiddenException("Learning is not enabled for this workspace");
    }
    if (!required.every(can)) {
      throw new ForbiddenException("Learning permission required");
    }
    return {
      scope: { tenantId, workspaceId },
      userId,
      can,
      access: {
        canManage: PathPermissionSets.manage.every(can),
        canAssign: RecordPermissionSets.manage.every(can),
      },
    };
  }
}

/** Permission sets used by training-path endpoints. Managing never works without reading. */
export const PathPermissionSets = {
  read: [LearningPermissions.pathsRead],
  manage: [LearningPermissions.pathsRead, LearningPermissions.pathsManage],
} as const satisfies Record<string, readonly LearningPermission[]>;

/**
 * Permission sets used by assignment endpoints. Seeing one's own training, a report's record or
 * a record to confirm is decided per record in `AssignmentVisibility`.
 */
export const RecordPermissionSets = {
  /** App enabled and workspace membership only; the use case narrows by record. */
  member: [],
  own: [LearningPermissions.ownRead],
  attestOwn: [LearningPermissions.ownRead, LearningPermissions.ownAttest],
  team: [LearningPermissions.recordsRead],
  manage: [LearningPermissions.pathsRead, LearningPermissions.recordsManage],
} as const satisfies Record<string, readonly LearningPermission[]>;
