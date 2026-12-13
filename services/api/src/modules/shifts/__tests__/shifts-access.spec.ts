import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import type { UseCaseContext } from "@corely/kernel";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import { buildDefaultRoleGrants } from "../../identity/permissions/default-role-grants";
import { buildPermissionCatalog } from "../../identity/permissions/permission-catalog";
import { RosterPermissionSets, ShiftsAccessService } from "../application/shifts-access.service";

const ctx: UseCaseContext = { tenantId: "t", workspaceId: "w", userId: "u" };
function service(
  allowed: string[],
  enabled: string[] = ["shifts", "people"],
  denied: string[] = []
) {
  return new ShiftsAccessService(
    {
      execute: async () => ({ permissions: { allowAll: false, allowed, denied } }),
    } as unknown as GetWorkspacePermissionsUseCase,
    {
      getTenantEntitlement: async () => ({ isAppEnabled: (id: string) => enabled.includes(id) }),
    } as unknown as TenantEntitlementService
  );
}

describe("ShiftsAccessService", () => {
  it("requires trusted context, both apps and every permission", async () => {
    const all = ["shifts.roster.read", "shifts.roster.manage", "shifts.roster.publish"];
    await expect(service(all).authorize({ ...ctx, workspaceId: undefined }, [])).rejects.toThrow(
      ForbiddenException
    );
    await expect(
      service(all, ["shifts"]).authorize(ctx, RosterPermissionSets.read)
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service(all, ["people"]).authorize(ctx, RosterPermissionSets.read)
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service(["shifts.roster.manage"]).authorize(ctx, RosterPermissionSets.manage)
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service(all, undefined, ["shifts.roster.publish"]).authorize(
        ctx,
        RosterPermissionSets.publish
      )
    ).rejects.toThrow(ForbiddenException);
    const auth = await service(["shifts.roster.read", "shifts.roster.manage"]).authorize(
      ctx,
      RosterPermissionSets.manage
    );
    expect(auth).toMatchObject({
      scope: { tenantId: "t", workspaceId: "w" },
      userId: "u",
      access: { canManage: true, canPublish: false },
    });
  });

  it("keeps full rosters out of automatic staff and read-only grants", () => {
    const defaults = buildDefaultRoleGrants(buildPermissionCatalog());
    for (const role of ["STAFF", "READ_ONLY"] as const) {
      const keys = defaults[role].map((grant) => grant.key);
      expect(keys).toContain("shifts.self.read");
      expect(keys.some((key) => key.startsWith("shifts.roster."))).toBe(false);
    }
    expect(defaults.OWNER.map((grant) => grant.key)).toEqual(
      expect.arrayContaining([
        "shifts.roster.read",
        "shifts.roster.manage",
        "shifts.roster.publish",
      ])
    );
  });
});
