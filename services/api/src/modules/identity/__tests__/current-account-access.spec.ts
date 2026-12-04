import { describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import type { UserRepositoryPort } from "../application/ports/user-repository.port";
import type { MembershipRepositoryPort } from "../application/ports/membership-repository.port";
import type { RolePermissionGrantRepositoryPort } from "../application/ports/role-permission-grant-repository.port";
import type { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { GetEffectivePermissionsUseCase } from "../application/use-cases/get-effective-permissions.usecase";
import { AuthorizeRequestContextUseCase } from "../application/use-cases/authorize-request-context.usecase";
import { Membership } from "../domain/entities/membership.entity";
import { User } from "../domain/entities/user.entity";
import { Email } from "../domain/value-objects/email.vo";
import { AuthorizeToolService } from "../../ai-copilot/application/services/authorize-tool.service";
import type { DomainToolPort } from "../../ai-copilot/application/ports/domain-tool.port";
import { z } from "zod";
const ctx = {
  tenantId: "tenant",
  workspaceId: "workspace",
  userId: "user",
  roleIds: ["stale-owner"],
};
function fixture() {
  const members = mockDeep<MembershipRepositoryPort>(),
    grants = mockDeep<RolePermissionGrantRepositoryPort>(),
    workspace = mockDeep<AuthorizeWorkspaceUseCase>(),
    users = mockDeep<Pick<UserRepositoryPort, "findById">>();
  members.findByTenantAndUser.mockResolvedValue(
    Membership.create("membership", "tenant", "user", "current")
  );
  grants.listByRoleIdsAndTenant.mockResolvedValue([{ key: "crm.deals.read", effect: "ALLOW" }]);
  users.findById.mockResolvedValue(
    User.create("user", Email.create("active@example.test"), "synthetic")
  );
  return {
    members,
    grants,
    workspace,
    users,
    permissions: new GetEffectivePermissionsUseCase(grants, members, workspace, users),
    request: new AuthorizeRequestContextUseCase(members, workspace, users),
  };
}
describe("Current account authority", () => {
  it("uses the current account and current grants on every call, even for privileged token claims", async () => {
    const f = fixture();
    await expect(f.request.execute(ctx)).resolves.toEqual({ roleIds: ["current"] });
    await expect(f.permissions.execute(ctx)).resolves.toMatchObject({
      permissions: { allowed: ["crm.deals.read"] },
    });
    f.users.findById.mockResolvedValue(
      User.create("user", Email.create("inactive@example.test"), "synthetic", null, "INACTIVE")
    );
    f.grants.listByRoleIdsAndTenant.mockClear();
    await expect(f.request.execute(ctx)).rejects.toThrow("active account");
    await expect(f.permissions.execute(ctx)).resolves.toEqual({
      permissions: { allowAll: false, allowed: [], denied: [] },
    });
    expect(f.grants.listByRoleIdsAndTenant).not.toHaveBeenCalled();
    f.users.findById.mockResolvedValue(null);
    await expect(f.request.execute({ ...ctx, tenantAdminRoleId: "host-admin" })).rejects.toThrow(
      "active account"
    );
  });
  it("denies server-tool exposure and execution immediately after account deactivation", async () => {
    const f = fixture(),
      entitlements = { isAppEnabled: vi.fn(async () => true) };
    const tools = new AuthorizeToolService(
      f.permissions,
      entitlements as unknown as ConstructorParameters<typeof AuthorizeToolService>[1]
    );
    const tool: DomainToolPort = {
      name: "test_crm_read",
      appId: "crm",
      kind: "server",
      description: "Synthetic read",
      inputSchema: z.object({}),
      requiredPermissions: ["crm.deals.read"],
      execute: vi.fn(),
    };
    expect(await tools.filterAllowed([tool], ctx)).toEqual([tool]);
    f.users.findById.mockResolvedValue(null);
    expect(await tools.filterAllowed([tool], ctx)).toEqual([]);
    await expect(tools.assert(tool, ctx)).rejects.toThrow("Tool access denied");
    expect(tool.execute).not.toHaveBeenCalled();
  });
});
