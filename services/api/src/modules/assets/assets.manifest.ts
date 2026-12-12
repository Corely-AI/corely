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
  description: "Equipment register with identifiers, condition, location and warranty dates",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["assets.equipment"],
  permissions: ["assets.equipment.read", "assets.equipment.manage"],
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
  ],
};
