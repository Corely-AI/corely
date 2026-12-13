import type { AppManifest } from "@corely/contracts";

/**
 * Corely Assets: an operational equipment register. Not inventory quantities, not bookable
 * resources, not fixed-asset accounting. Disabled by default while pilot demand remains
 * unvalidated (see p2-promotion-criteria).
 */
export const assetsAppManifest: AppManifest = {
  appId: "assets",
  name: "Assets",
  tier: 1,
  version: "1.0.0",
  description: "Equipment register with condition, handovers, due returns and warranty dates",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["assets.equipment", "assets.custody"],
  permissions: [
    "assets.equipment.read",
    "assets.equipment.manage",
    "assets.custody.read",
    "assets.custody.manage",
    "assets.self.read",
  ],
  entitlement: { enabledFeatureKey: "app.assets.enabled", defaultEnabled: false },
  directory: {
    menuId: "assets-equipment",
    logo: { iconKey: "Boxes", tone: "accent" },
    displayName: { en: "Assets", de: "Ausstattung", vi: "Tài sản" },
    category: "operations",
  },
  menu: [
    {
      id: "assets-equipment",
      scope: "web",
      section: "team",
      labelKey: "nav.assetsEquipment",
      defaultLabel: "Equipment",
      route: "/equipment",
      icon: "Boxes",
      order: 6,
      requiresPermissions: ["assets.equipment.read"],
      requiresCapabilities: ["assets.equipment"],
    },
    {
      id: "assets-custody",
      scope: "web",
      section: "team",
      labelKey: "nav.assetsCustody",
      defaultLabel: "Equipment handovers",
      route: "/equipment/custody",
      icon: "Boxes",
      order: 7,
      requiresApps: ["people"],
      requiresPermissions: ["assets.equipment.read", "assets.custody.read"],
      requiresCapabilities: ["assets.custody"],
    },
    {
      id: "assets-follow-ups",
      scope: "web",
      section: "team",
      labelKey: "nav.assetsFollowUps",
      defaultLabel: "Due returns and warranties",
      route: "/equipment/follow-ups",
      icon: "Boxes",
      order: 8,
      requiresPermissions: ["assets.equipment.read"],
      requiresCapabilities: ["assets.equipment"],
    },
    {
      id: "assets-mine",
      scope: "web",
      section: "team",
      labelKey: "nav.assetsMine",
      defaultLabel: "My equipment",
      route: "/equipment/mine",
      icon: "Boxes",
      order: 9,
      requiresApps: ["people"],
      requiresPermissions: ["assets.self.read"],
      requiresCapabilities: ["assets.custody"],
    },
  ],
};
