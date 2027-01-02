import { ForbiddenException, Injectable } from "@nestjs/common";
import {
  TEAM_MEETINGS_APP_ID,
  TeamMeetingsPermissions,
  type TeamMeetingsPermission,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { StaffOperationsLookup } from "../../people/public";
import { TenantEntitlementService } from "../../platform/public";
import type { MeetingActor } from "../domain/meeting";
import type { TeamMeetingsScope } from "./ports/team-meetings-repository.port";

export interface TeamMeetingsAuthorization {
  scope: TeamMeetingsScope;
  actor: MeetingActor;
  /** The tenant has assistance switched on. It never widens what a person may read or change. */
  assistance: boolean;
}

type PermissionSet = { allowed?: string[]; denied?: string[]; allowAll?: boolean };
function grantsPermission(permissions: PermissionSet, key: string): boolean {
  return (
    !permissions.denied?.includes(key) &&
    Boolean(permissions.allowAll || permissions.allowed?.includes(key))
  );
}

/** Every endpoint needs `participate`; `manage` adds access to meetings one does not attend. */
export const TeamMeetingsPermissionSets = {
  participate: [TeamMeetingsPermissions.participate],
} as const satisfies Record<string, readonly TeamMeetingsPermission[]>;

/**
 * Server-side authorization for meeting notes. Requires trusted tenant/workspace/user context,
 * the app enabled for the tenant together with People (participants are staff profiles), and the
 * participate permission. Whether one meeting may be read is decided per record, from its
 * participants. Menu visibility is never relied upon.
 */
@Injectable()
export class TeamMeetingsAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly staff: StaffOperationsLookup
  ) {}

  async authorize(
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<TeamMeetingsAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (!entitlement.isAppEnabled(TEAM_MEETINGS_APP_ID)) {
      throw new ForbiddenException("Meeting notes are not enabled for this workspace");
    }
    if (!entitlement.isAppEnabled("people")) {
      throw new ForbiddenException("Meeting notes need the People app");
    }
    if (!grantsPermission(permissions, TeamMeetingsPermissions.participate)) {
      throw new ForbiddenException("Meeting notes permission required");
    }
    const scope = { tenantId, workspaceId };
    const self = await this.staff.forAccount(scope, userId, tx);
    return {
      scope,
      actor: {
        userId,
        staffId: self?.id ?? null,
        canManage: grantsPermission(permissions, TeamMeetingsPermissions.manage),
      },
      assistance: entitlement.isAppEnabled("ai-copilot"),
    };
  }
}
