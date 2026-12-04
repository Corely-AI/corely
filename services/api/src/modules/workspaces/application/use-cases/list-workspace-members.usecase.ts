import { Inject, Injectable, ForbiddenException } from "@nestjs/common";
import type { ListWorkspaceMembersOutput } from "@corely/contracts";
import type { WorkspaceRepositoryPort } from "../ports/workspace-repository.port";
import { WORKSPACE_REPOSITORY_PORT } from "../ports/workspace-repository.port";

export interface ListWorkspaceMembersCommand {
  tenantId: string;
  userId: string;
  workspaceId: string;
}

@Injectable()
export class ListWorkspaceMembersUseCase {
  constructor(
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaceRepo: WorkspaceRepositoryPort
  ) {}

  async execute(command: ListWorkspaceMembersCommand): Promise<ListWorkspaceMembersOutput> {
    const hasAccess = await this.workspaceRepo.checkUserHasWorkspaceAccess(
      command.tenantId,
      command.workspaceId,
      command.userId
    );

    if (!hasAccess) {
      throw new ForbiddenException("You do not have access to this workspace");
    }

    const members = await this.workspaceRepo.listMembers(command.workspaceId);

    const member = await this.workspaceRepo.getMembershipByUserAndWorkspace(
      command.workspaceId,
      command.userId
    );
    const invites =
      member?.status === "ACTIVE" && ["OWNER", "ADMIN"].includes(member.role)
        ? await this.workspaceRepo.listInvites(command.workspaceId)
        : [];

    return { members, invites: invites.length ? invites : undefined };
  }
}
