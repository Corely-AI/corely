import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import type { UseCaseContext } from "@corely/kernel";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import { buildDefaultRoleGrants } from "../../identity/permissions/default-role-grants";
import { buildPermissionCatalog } from "../../identity/permissions/permission-catalog";
import {
  AssetsAccessService,
  CustodyPermissionSets,
  EquipmentPermissionSets,
} from "../application/assets-access.service";
import { assetsAppManifest } from "../assets.manifest";

const ctx: UseCaseContext = { tenantId: "t", workspaceId: "w", userId: "u" };
function service(allowed: string[], enabled = true, denied: string[] = [], people = true) {
  return new AssetsAccessService(
    {
      execute: async () => ({ permissions: { allowAll: false, allowed, denied } }),
    } as unknown as GetWorkspacePermissionsUseCase,
    {
      getTenantEntitlement: async () => ({
        isAppEnabled: (id: string) => (enabled && id === "assets") || (people && id === "people"),
      }),
    } as unknown as TenantEntitlementService
  );
}

describe("AssetsAccessService", () => {
  const all = ["assets.equipment.read", "assets.equipment.manage"];

  it("requires trusted context, the enabled app and every permission", async () => {
    for (const missing of ["tenantId", "workspaceId", "userId"] as const) {
      await expect(service(all).authorize({ ...ctx, [missing]: undefined }, [])).rejects.toThrow(
        ForbiddenException
      );
    }
    await expect(service(all, false).authorize(ctx, EquipmentPermissionSets.read)).rejects.toThrow(
      ForbiddenException
    );
    await expect(
      service(["assets.equipment.manage"]).authorize(ctx, EquipmentPermissionSets.manage)
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service(all, true, ["assets.equipment.manage"]).authorize(ctx, EquipmentPermissionSets.manage)
    ).rejects.toThrow(ForbiddenException);
    expect(await service(all).authorize(ctx, EquipmentPermissionSets.manage)).toMatchObject({
      scope: { tenantId: "t", workspaceId: "w" },
      userId: "u",
      access: { canManage: true },
    });
    expect(
      (await service(["assets.equipment.read"]).authorize(ctx, EquipmentPermissionSets.read)).access
    ).toEqual({ canManage: false, canReadCustody: false, canManageCustody: false });
  });

  it("keeps custody separate from the register and tied to the People app", async () => {
    const custody = [...all, "assets.custody.read", "assets.custody.manage", "assets.self.read"];
    await expect(service(all).authorize(ctx, CustodyPermissionSets.read)).rejects.toThrow(
      ForbiddenException
    );
    expect((await service(custody).authorize(ctx, CustodyPermissionSets.manage)).access).toEqual({
      canManage: true,
      canReadCustody: true,
      canManageCustody: true,
    });
    const withoutPeople = service(custody, true, [], false);
    for (const set of Object.values(CustodyPermissionSets)) {
      await expect(withoutPeople.authorize(ctx, set)).rejects.toThrow(ForbiddenException);
    }
    expect((await withoutPeople.authorize(ctx, EquipmentPermissionSets.manage)).access).toEqual({
      canManage: true,
      canReadCustody: false,
      canManageCustody: false,
    });
  });

  it("gives staff lookup only and keeps register changes to owners and admins", () => {
    const defaults = buildDefaultRoleGrants(buildPermissionCatalog());
    for (const role of ["STAFF", "READ_ONLY"] as const) {
      const keys = defaults[role].map((grant) => grant.key);
      expect(keys).toContain("assets.equipment.read");
      expect(keys).toContain("assets.self.read");
      for (const key of [
        "assets.equipment.manage",
        "assets.custody.read",
        "assets.custody.manage",
      ]) {
        expect(keys).not.toContain(key);
      }
    }
    expect(defaults.ACCOUNTANT.some((grant) => grant.key.startsWith("assets."))).toBe(false);
    expect(defaults.OWNER.map((grant) => grant.key)).toEqual(expect.arrayContaining(all));
  });

  it("ships disabled by default with a catalog entry for each manifest permission", () => {
    expect(assetsAppManifest.entitlement).toMatchObject({ defaultEnabled: false });
    const catalog = buildPermissionCatalog().flatMap((group) =>
      group.permissions.map((permission) => permission.key)
    );
    expect(catalog).toEqual(expect.arrayContaining(assetsAppManifest.permissions ?? []));
  });
});
