import type { AppManifest } from "@corely/contracts";

export const hiringAppManifest: AppManifest = {
  appId: "hiring",
  name: "Hiring",
  tier: 1,
  version: "1.0.0",
  description: "Restricted openings and candidate register",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["hiring.register"],
  permissions: ["hiring.manage"],
  entitlement: { enabledFeatureKey: "app.hiring.enabled", defaultEnabled: false },
  directory: {
    menuId: "hiring",
    logo: { iconKey: "Users", tone: "accent" },
    displayName: { en: "Hiring", de: "Personalgewinnung", vi: "Tuyển dụng" },
    category: "operations",
  },
  // Managers are assigned per opening. The API resolves assignment access.
  menu: [
    {
      id: "hiring",
      scope: "web",
      section: "team",
      labelKey: "nav.hiring",
      defaultLabel: "Hiring",
      route: "/hiring",
      icon: "Users",
      order: 10,
      requiresCapabilities: ["hiring.register"],
    },
  ],
};
