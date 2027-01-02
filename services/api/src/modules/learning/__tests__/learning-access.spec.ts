import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import {
  CreateTrainingPathSchema,
  TrainingLinkUrlSchema,
  UpdateTrainingPathSchema,
} from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import { buildDefaultRoleGrants } from "../../identity/permissions/default-role-grants";
import { buildPermissionCatalog } from "../../identity/permissions/permission-catalog";
import { LearningAccessService, PathPermissionSets } from "../application/learning-access.service";
import { learningAppManifest } from "../learning.manifest";

const ctx: UseCaseContext = { tenantId: "t", workspaceId: "w", userId: "u" };
function service(allowed: string[], enabled = true, denied: string[] = []) {
  return new LearningAccessService(
    {
      execute: async () => ({ permissions: { allowAll: false, allowed, denied } }),
    } as unknown as GetWorkspacePermissionsUseCase,
    {
      getTenantEntitlement: async () => ({
        isAppEnabled: (id: string) => enabled && id === "learning",
      }),
    } as unknown as TenantEntitlementService
  );
}

describe("LearningAccessService", () => {
  const all = ["learning.paths.read", "learning.paths.manage"];

  it("requires trusted context, the enabled app and every permission", async () => {
    for (const missing of ["tenantId", "workspaceId", "userId"] as const) {
      await expect(service(all).authorize({ ...ctx, [missing]: undefined }, [])).rejects.toThrow(
        ForbiddenException
      );
    }
    await expect(service(all, false).authorize(ctx, PathPermissionSets.read)).rejects.toThrow(
      ForbiddenException
    );
    // Managing never works without reading, and an explicit denial wins.
    await expect(
      service(["learning.paths.manage"]).authorize(ctx, PathPermissionSets.manage)
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service(all, true, ["learning.paths.manage"]).authorize(ctx, PathPermissionSets.manage)
    ).rejects.toThrow(ForbiddenException);
    expect(await service(all).authorize(ctx, PathPermissionSets.manage)).toMatchObject({
      scope: { tenantId: "t", workspaceId: "w" },
      userId: "u",
      access: { canManage: true },
    });
    expect(
      (await service(["learning.paths.read"]).authorize(ctx, PathPermissionSets.read)).access
    ).toEqual({ canManage: false, canAssign: false });
  });

  it("gives staff read access only and keeps path changes to owners and admins", () => {
    const defaults = buildDefaultRoleGrants(buildPermissionCatalog());
    for (const role of ["STAFF", "READ_ONLY"] as const) {
      const keys = defaults[role].map((grant) => grant.key);
      expect(keys).toContain("learning.paths.read");
      expect(keys).not.toContain("learning.paths.manage");
    }
    // Staff see and attest their own training; other people's records need an explicit grant.
    const staff = defaults.STAFF.map((grant) => grant.key);
    expect(staff).toEqual(expect.arrayContaining(["learning.own.read", "learning.own.attest"]));
    expect(staff).not.toContain("learning.records.read");
    expect(staff).not.toContain("learning.records.manage");
    const readOnly = defaults.READ_ONLY.map((grant) => grant.key);
    expect(readOnly).toContain("learning.own.read");
    expect(readOnly).not.toContain("learning.own.attest");
    expect(readOnly).not.toContain("learning.records.read");
    expect(defaults.ACCOUNTANT.some((grant) => grant.key.startsWith("learning."))).toBe(false);
    expect(defaults.OWNER.map((grant) => grant.key)).toEqual(expect.arrayContaining(all));
  });

  it("shows records and the overview in the menu to managers and to training owners", () => {
    for (const menuId of ["learning-records", "learning-overview"]) {
      const item = learningAppManifest.menu.find(({ id }) => id === menuId);
      expect(item?.requiresPermissions).toBeUndefined();
      expect(item?.accessAnyOf).toEqual([
        { permission: "learning.records.read" },
        { permission: "learning.records.manage" },
      ]);
    }
  });

  it("ships disabled by default with a catalog entry for each manifest permission", () => {
    expect(learningAppManifest.entitlement).toMatchObject({ defaultEnabled: false });
    const catalog = buildPermissionCatalog().flatMap((group) =>
      group.permissions.map((permission) => permission.key)
    );
    expect(catalog).toEqual(expect.arrayContaining(learningAppManifest.permissions ?? []));
  });
});

describe("training path contracts", () => {
  it("accept only plain web addresses for links", () => {
    expect(TrainingLinkUrlSchema.safeParse("https://example.invalid/guide").success).toBe(true);
    for (const url of [
      "javascript:alert(1)",
      "ftp://example.invalid/file",
      "https://user:secret@example.invalid/guide",
      "not a url",
    ]) {
      expect(TrainingLinkUrlSchema.safeParse(url).success).toBe(false);
    }
  });

  it("reject unknown fields, such as a score, a grade or copied procedure content", () => {
    const step = { kind: "procedure", procedureId: "11111111-1111-4111-8111-111111111111" };
    expect(CreateTrainingPathSchema.safeParse({ name: "Path", steps: [step] }).success).toBe(true);
    expect(CreateTrainingPathSchema.safeParse({ name: "Path", passingScore: 80 }).success).toBe(
      false
    );
    expect(
      CreateTrainingPathSchema.safeParse({
        name: "Path",
        steps: [{ ...step, title: "Copied title", text: "Copied content" }],
      }).success
    ).toBe(false);
    expect(
      UpdateTrainingPathSchema.safeParse({
        version: 1,
        name: "Path",
        description: null,
        ownerUserId: "u",
        steps: [],
        status: "published",
      }).success
    ).toBe(false);
  });
});
