import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Inject,
  Logger,
} from "@nestjs/common";
import type {
  AppLaunchId,
  MenuGroup,
  SurfaceId,
  WorkspaceConfig,
  WorkspaceNavigationGroup,
  WorkspaceMembershipRole,
  WorkspacePackageId,
} from "@corely/contracts";
import { MenuComposerService } from "../services/menu-composer.service";
import { WorkspaceExperienceResolverService } from "../services/workspace-experience-resolver.service";
import { WorkspaceTemplateService } from "../services/workspace-template.service";
import {
  buildSurfaceResolutionLogFields,
  evaluateSurfaceAwareRequest,
  type SurfaceResolutionSource,
} from "../../../../shared/request-context/request-surface";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../workspaces/application/ports/workspace-repository.port";
import { OperationalPackageService } from "../services/operational-package.service";

export interface GetWorkspaceConfigInput {
  launchId?: AppLaunchId;
  tenantId: string;
  userId: string;
  tenantAdminRoleId?: string;
  workspaceId: string;
  permissions: string[];
  scope: "web" | "pos";
  surfaceId: SurfaceId;
  trustedSurfaceId?: SurfaceId | null;
  declaredSurfaceId?: string;
  surfaceResolutionSource: SurfaceResolutionSource;
  surfaceHeaderMismatch: boolean;
  route: string;
  packageId?: WorkspacePackageId;
}

@Injectable()
export class GetWorkspaceConfigUseCase {
  private readonly logger = new Logger(GetWorkspaceConfigUseCase.name);

  constructor(
    private readonly menuComposer: MenuComposerService,
    private readonly experienceResolver: WorkspaceExperienceResolverService,
    private readonly templateService: WorkspaceTemplateService,
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaceRepo: WorkspaceRepositoryPort,
    private readonly operationalPackages: OperationalPackageService
  ) {}

  async execute(input: GetWorkspaceConfigInput): Promise<WorkspaceConfig> {
    if (input.packageId && input.launchId) {
      throw new BadRequestException("Choose either an operational package or a focused app");
    }
    if (
      input.packageId &&
      (input.scope !== "web" || !["platform", "app"].includes(input.surfaceId))
    ) {
      throw new BadRequestException("The operational package uses the existing OpenBuk web client");
    }
    if (
      input.launchId &&
      (input.scope !== "web" || !["platform", "app"].includes(input.surfaceId))
    ) {
      throw new BadRequestException("Focused apps require the platform web surface");
    }
    const surfaceLogFields = buildSurfaceResolutionLogFields({
      requestContext: {
        surfaceId: input.surfaceId,
        trustedSurfaceId: input.trustedSurfaceId,
        declaredSurfaceId: input.declaredSurfaceId,
        surfaceResolutionSource: input.surfaceResolutionSource,
        surfaceHeaderMismatch: input.surfaceHeaderMismatch,
        workspaceId: input.workspaceId,
      },
      route: input.route,
      workspaceId: input.workspaceId,
    });
    const surfacePolicy = evaluateSurfaceAwareRequest(
      {
        declaredSurfaceId: input.declaredSurfaceId,
        surfaceHeaderMismatch: input.surfaceHeaderMismatch,
        surfaceResolutionSource: input.surfaceResolutionSource,
        trustedSurfaceId: input.trustedSurfaceId,
      },
      input.scope
    );

    if (!surfacePolicy.ok) {
      this.logger.warn(
        JSON.stringify({
          event: "workspace-config.surface-resolution-rejected",
          ...surfaceLogFields,
          reason: surfacePolicy.errorCode,
        })
      );
      throw new BadRequestException(surfacePolicy.message);
    }

    const hasAccess = await this.workspaceRepo.checkUserHasWorkspaceAccess(
      input.tenantId,
      input.workspaceId,
      input.userId
    );
    if (!hasAccess && !input.tenantAdminRoleId) {
      if (
        !(await this.workspaceRepo.getWorkspaceByIdWithLegalEntity(
          input.tenantId,
          input.workspaceId
        ))
      ) {
        throw new NotFoundException("Workspace not found");
      }
      throw new ForbiddenException("You do not have access to this workspace");
    }

    const experience = await this.experienceResolver.resolve({
      tenantId: input.tenantId,
      userId: input.userId,
      workspaceId: input.workspaceId,
      surfaceId: input.surfaceId,
      defaultApps:
        input.launchId || input.packageId || input.surfaceId === "crm"
          ? "connected-customers"
          : "baseline",
      permissions: input.permissions,
      packageId: input.packageId,
    });

    if (experience.surfaceId === "pos" && !experience.verticalId) {
      this.logger.warn(
        JSON.stringify({
          event: "workspace-config.vertical-resolution-missing",
          ...surfaceLogFields,
          resolvedSurfaceId: experience.surfaceId,
          resolvedVerticalId: experience.verticalId,
          fallbackSurfaceResolution: input.surfaceResolutionSource !== "proxy-key",
        })
      );
      throw new BadRequestException(
        "POS workspace configuration requires a configured workspace vertical"
      );
    }

    this.logger.log(
      JSON.stringify({
        event: "workspace-config.surface-resolution",
        ...surfaceLogFields,
        resolvedSurfaceId: experience.surfaceId,
        resolvedVerticalId: experience.verticalId,
        fallbackSurfaceResolution: input.surfaceResolutionSource !== "proxy-key",
      })
    );

    const workspace = experience.workspace;
    if (!workspace || !workspace.legalEntity) {
      throw new NotFoundException("Workspace not found");
    }

    const workspaceKind = experience.workspaceKind;
    const capabilities = experience.capabilities;

    const menu = input.packageId
      ? { groups: [] }
      : await this.menuComposer.composeMenuTree({
          launchId: input.launchId,
          tenantId: input.tenantId,
          userId: input.userId,
          permissions: experience.permissions,
          scope: input.scope,
          surfaceId: experience.surfaceId,
          verticalId: experience.verticalId,
          entitlement: experience.entitlement,
          capabilityFilter: experience.enabledCapabilities,
          capabilityKeys: experience.capabilityKeys,
        });

    const membership = await this.workspaceRepo.getMembershipByUserAndWorkspace(
      input.workspaceId,
      input.userId
    );
    const membershipRole = (
      input.tenantAdminRoleId ? "ADMIN" : (membership?.role ?? "MEMBER")
    ) as WorkspaceMembershipRole;
    const isWorkspaceAdmin = membershipRole === "OWNER" || membershipRole === "ADMIN";
    const operationalPackage = input.packageId
      ? await this.operationalPackages.compose(experience, isWorkspaceAdmin)
      : undefined;

    return {
      ...(input.launchId ? { launchId: input.launchId } : {}),
      workspaceId: workspace.id,
      surfaceId: experience.surfaceId,
      verticalId: experience.verticalId,
      kind: workspaceKind,
      capabilities,
      terminology: this.templateService.getDefaultTerminology(),
      navigation: {
        groups: this.buildNavigationGroups(menu.groups),
      },
      home: {
        widgets:
          input.packageId || input.launchId ? [] : this.templateService.getDefaultHomeWidgets(),
      },
      currentUser: {
        membershipRole,
        isWorkspaceAdmin,
      },
      computedAt: new Date().toISOString(),
      ...(operationalPackage ? { operationalPackage } : {}),
    };
  }

  private buildNavigationGroups(groups: MenuGroup[]): WorkspaceNavigationGroup[] {
    return groups.map((group, index) => ({
      id: group.appId,
      labelKey: group.labelKey ?? group.defaultLabel,
      defaultLabel: group.defaultLabel,
      order: index + 1,
      items: group.items,
    }));
  }
}
