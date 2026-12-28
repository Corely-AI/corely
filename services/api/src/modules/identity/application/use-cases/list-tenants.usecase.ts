import { Inject, Injectable } from "@nestjs/common";
import {
  type BillingMethod,
  type TenantPlan,
  type TenantPlanStatus,
  type ListTenantsOutput,
  type TenantStatus,
} from "@corely/contracts";
import { type UseCaseContext } from "@corely/kernel";
import {
  TENANT_REPOSITORY_TOKEN,
  type TenantRepositoryPort,
} from "../ports/tenant-repository.port";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../ports/role-permission-grant-repository.port";
import {
  assertPlatformPermission,
  PLATFORM_PERMISSION_KEYS,
} from "../policies/platform-permissions.policy";
import { ActiveWorkspaceQuery } from "../../../workspaces/public";
import { buildPageInfo } from "../../../../shared/http/pagination";

export interface ListTenantsQuery {
  actorUserId: string;
  q?: string;
  status?: TenantStatus;
  page?: number;
  pageSize?: number;
  sort?: string | string[];
}

@Injectable()
export class ListTenantsUseCase {
  constructor(
    @Inject(TENANT_REPOSITORY_TOKEN) private readonly tenantRepo: TenantRepositoryPort,
    @Inject(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
    private readonly grantRepo: RolePermissionGrantRepositoryPort,
    @Inject(ActiveWorkspaceQuery)
    private readonly workspaces: Pick<
      ActiveWorkspaceQuery,
      "findTenantIdsByName" | "listNamesForTenants"
    >
  ) {}

  async execute(query: ListTenantsQuery, ctx: UseCaseContext): Promise<ListTenantsOutput> {
    await assertPlatformPermission(ctx, PLATFORM_PERMISSION_KEYS.tenants.read, {
      grantRepo: this.grantRepo,
    });

    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.max(query.pageSize ?? 20, 1);
    const sort = Array.isArray(query.sort) ? query.sort[0] : query.sort;

    const q = query.q?.trim();
    const workspaceMatchTenantIds = q ? await this.workspaces.findTenantIdsByName(q) : [];
    const { items, signupEmails, total } = await this.tenantRepo.listAll({
      q,
      workspaceMatchTenantIds,
      status: query.status,
      page,
      pageSize,
      sort,
    });

    const workspaceNames = new Map<string, string[]>();
    if (items.length) {
      for (const { tenantId, name } of await this.workspaces.listNamesForTenants(
        items.map((item) => item.getId())
      )) {
        const names = workspaceNames.get(tenantId) ?? [];
        names.push(name);
        workspaceNames.set(tenantId, names);
      }
    }

    return {
      tenants: items.map((tenant) => ({
        id: tenant.getId(),
        name: tenant.getName(),
        slug: tenant.getSlug(),
        status: tenant.getStatus() as TenantStatus,
        plan: tenant.getPlan() as TenantPlan | null,
        planStatus: tenant.getPlanStatus() as TenantPlanStatus | null,
        billingMethod: tenant.getBillingMethod() as BillingMethod | null,
        signupEmail: signupEmails.get(tenant.getId()) ?? null,
        workspaceNames: workspaceNames.get(tenant.getId()) ?? [],
        billingNote: tenant.getBillingNote(),
        planUpdatedAt: tenant.getPlanUpdatedAt()?.toISOString() ?? null,
        planUpdatedBy: tenant.getPlanUpdatedBy(),
      })),
      pageInfo: buildPageInfo(total, page, pageSize),
    };
  }
}
