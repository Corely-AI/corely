import { describe, expect, it } from "vitest";
import { buildDefaultRoleGrants } from "../../identity/permissions/default-role-grants";
import { buildPermissionCatalog } from "../../identity/permissions/permission-catalog";
import { portfolioAppManifest } from "../../portfolio/portfolio.manifest";
import { initiativesAppManifest } from "../initiatives.manifest";

describe("Initiatives app registration", () => {
  it("ships disabled by default with a catalog entry for each manifest permission", () => {
    expect(initiativesAppManifest.entitlement).toMatchObject({ defaultEnabled: false });
    const catalog = buildPermissionCatalog().flatMap((group) =>
      group.permissions.map((permission) => permission.key)
    );
    expect(catalog).toEqual(expect.arrayContaining(initiativesAppManifest.permissions ?? []));
  });

  it("does not share an id, route, label or permission with Portfolio projects", () => {
    const names = (manifest: typeof initiativesAppManifest) => [
      manifest.appId,
      manifest.name,
      ...(manifest.permissions ?? []),
      ...manifest.menu.flatMap(({ id, route, labelKey, defaultLabel }) => [
        id,
        route,
        labelKey,
        defaultLabel,
      ]),
    ];
    const portfolio = names(portfolioAppManifest);
    expect(names(initiativesAppManifest).filter((name) => portfolio.includes(name))).toEqual([]);
  });

  it("lets staff open the app and keeps managing to owners and admins", () => {
    const defaults = buildDefaultRoleGrants(buildPermissionCatalog());
    for (const role of ["STAFF", "READ_ONLY"] as const) {
      const keys = defaults[role].map((grant) => grant.key);
      expect(keys).toContain("initiatives.read");
      expect(keys).not.toContain("initiatives.manage");
    }
    expect(defaults.OWNER.map((grant) => grant.key)).toEqual(
      expect.arrayContaining(["initiatives.read", "initiatives.manage"])
    );
  });
});
