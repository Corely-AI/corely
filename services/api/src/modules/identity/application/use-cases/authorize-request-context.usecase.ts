import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { USER_REPOSITORY_TOKEN, type UserRepositoryPort } from "../ports/user-repository.port";
import type { UseCaseContext } from "@corely/kernel";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  MEMBERSHIP_REPOSITORY_TOKEN,
  type MembershipRepositoryPort,
} from "../ports/membership-repository.port";

/** Validates authenticated context without granting any resource permission. */
@Injectable()
export class AuthorizeRequestContextUseCase {
  constructor(
    @Inject(MEMBERSHIP_REPOSITORY_TOKEN) private readonly memberships: MembershipRepositoryPort,
    private readonly authorizeWorkspace: AuthorizeWorkspaceUseCase,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: Pick<UserRepositoryPort, "findById">
  ) {}

  async execute(ctx: UseCaseContext): Promise<{ roleIds: string[] }> {
    if (!ctx.userId || ctx.tenantId === undefined) {
      throw new ForbiddenException("Authenticated tenant or host context required");
    }
    if (!(await this.users.findById(ctx.userId))?.isActive()) {
      throw new ForbiddenException("An active account is required");
    }
    const roleId =
      ctx.tenantAdminRoleId ??
      (await this.memberships.findByTenantAndUser(ctx.tenantId, ctx.userId))?.getRoleId();
    if (!roleId || (ctx.tenantAdminRoleId && !ctx.tenantId)) {
      throw new ForbiddenException("Current tenant membership required");
    }
    if (ctx.workspaceId) {
      if (!ctx.tenantId) {
        throw new ForbiddenException("Workspace requires tenant context");
      }
      await this.authorizeWorkspace.execute({
        tenantId: ctx.tenantId,
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        ...(ctx.tenantAdminRoleId ? { tenantAdminRoleId: ctx.tenantAdminRoleId } : {}),
      });
    }
    return { roleIds: [roleId] };
  }
}
