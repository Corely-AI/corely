import type { AppManifest } from "@corely/contracts";

/**
 * Corely Projects (catalog app #06): a register of larger initiatives. Not the Portfolio showcase
 * projects and not a task system. Disabled by default while demand remains unvalidated (see
 * p2-promotion-criteria).
 */
export const initiativesAppManifest: AppManifest = {
  appId: "initiatives",
  name: "Initiatives",
  tier: 1,
  version: "1.0.0",
  description: "Register of larger initiatives with an owner, members, dates and status",
  dependencies: ["people"],
  allowedSurfaces: ["platform"],
  capabilities: ["initiatives.register"],
  permissions: ["initiatives.read", "initiatives.manage"],
  entitlement: { enabledFeatureKey: "app.initiatives.enabled", defaultEnabled: false },
  directory: {
    menuId: "initiatives-register",
    logo: { iconKey: "Map", tone: "accent" },
    displayName: { en: "Initiatives", de: "Initiativen", vi: "Sáng kiến" },
    category: "operations",
  },
  menu: [
    {
      id: "initiatives-register",
      scope: "web",
      section: "team",
      labelKey: "nav.initiatives",
      defaultLabel: "Initiatives",
      route: "/initiatives",
      icon: "Map",
      order: 10,
      requiresApps: ["people"],
      requiresPermissions: ["initiatives.read"],
      requiresCapabilities: ["initiatives.register"],
    },
  ],
};
