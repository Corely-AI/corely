import { ActiveWorkspaceQuery } from "./infrastructure/prisma-active-workspace.query";
import { WorkspaceSettingsUpdateGuard } from "./adapters/http/workspace-settings-update.guard";
import { PilotSetupController } from "./adapters/http/pilot-setup.controller";
import { PilotSetupUseCase } from "./application/use-cases/pilot-setup.usecase";
import { PILOT_SETUP_REPOSITORY } from "./application/ports/pilot-setup-repository.port";
import { PrismaPilotSetupRepository } from "./infrastructure/adapters/prisma-pilot-setup-repository.adapter";
import { AuthorizeWorkspaceUseCase } from "./application/use-cases/authorize-workspace.usecase";
import { Module, forwardRef } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { IdentityModule } from "../identity/identity.module";
import { WorkspacesController } from "./adapters/http/workspaces.controller";
import { PrismaWorkspaceRepository } from "./infrastructure/adapters/prisma-workspace-repository.adapter";
import { WORKSPACE_REPOSITORY_PORT } from "./application/ports/workspace-repository.port";
import { CreateWorkspaceUseCase } from "./application/use-cases/create-workspace.usecase";
import { ListWorkspacesUseCase } from "./application/use-cases/list-workspaces.usecase";
import { GetWorkspaceUseCase } from "./application/use-cases/get-workspace.usecase";
import { UpdateWorkspaceUseCase } from "./application/use-cases/update-workspace.usecase";
import { UpgradeWorkspaceUseCase } from "./application/use-cases/upgrade-workspace.usecase";
import { AddWorkspaceDomainUseCase } from "./application/use-cases/add-workspace-domain.usecase";
import { DeleteWorkspaceDomainUseCase } from "./application/use-cases/delete-workspace-domain.usecase";
import { SetPrimaryWorkspaceDomainUseCase } from "./application/use-cases/set-primary-workspace-domain.usecase";
import { ListWorkspaceMembersUseCase } from "./application/use-cases/list-workspace-members.usecase";
import { DeleteWorkspaceUseCase } from "./application/use-cases/delete-workspace.usecase";
import { IdempotencyInterceptor } from "../../shared/infrastructure/idempotency/IdempotencyInterceptor";
import { KernelModule } from "../../shared/kernel/kernel.module";

@Module({
  imports: [DataModule, forwardRef(() => IdentityModule), KernelModule],
  controllers: [PilotSetupController, WorkspacesController],
  providers: [
    ActiveWorkspaceQuery,
    WorkspaceSettingsUpdateGuard,
    PilotSetupUseCase,
    { provide: PILOT_SETUP_REPOSITORY, useClass: PrismaPilotSetupRepository },
    AuthorizeWorkspaceUseCase,
    // Repository
    PrismaWorkspaceRepository,
    { provide: WORKSPACE_REPOSITORY_PORT, useExisting: PrismaWorkspaceRepository },

    IdempotencyInterceptor,

    // Use Cases
    CreateWorkspaceUseCase,
    ListWorkspacesUseCase,
    GetWorkspaceUseCase,
    UpdateWorkspaceUseCase,
    UpgradeWorkspaceUseCase,
    AddWorkspaceDomainUseCase,
    DeleteWorkspaceDomainUseCase,
    SetPrimaryWorkspaceDomainUseCase,
    ListWorkspaceMembersUseCase,
    DeleteWorkspaceUseCase,
  ],
  exports: [
    ActiveWorkspaceQuery,
    PilotSetupUseCase,
    AuthorizeWorkspaceUseCase,
    // Expose repository + token so external modules (e.g., TestHarness) can inject it
    PrismaWorkspaceRepository,
    WORKSPACE_REPOSITORY_PORT,
    CreateWorkspaceUseCase,
    ListWorkspacesUseCase,
    GetWorkspaceUseCase,
    UpdateWorkspaceUseCase,
    UpgradeWorkspaceUseCase,
    AddWorkspaceDomainUseCase,
    DeleteWorkspaceDomainUseCase,
    SetPrimaryWorkspaceDomainUseCase,
    ListWorkspaceMembersUseCase,
    DeleteWorkspaceUseCase,
  ],
})
export class WorkspacesModule {}
