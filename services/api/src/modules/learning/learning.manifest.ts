import type { AppManifest } from "@corely/contracts";

/**
 * Corely Learning: training paths made of published Knowledge procedures and approved links.
 * Not course authoring, not grading, and not the `classes` education vertical. Disabled by
 * default while demand remains unvalidated (see docs/products/corely/learning.md).
 */
export const learningAppManifest: AppManifest = {
  appId: "learning",
  name: "Learning",
  tier: 1,
  version: "1.0.0",
  description: "Training paths built from published procedures and approved links",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["learning.paths"],
  permissions: ["learning.paths.read", "learning.paths.manage"],
  entitlement: { enabledFeatureKey: "app.learning.enabled", defaultEnabled: false },
  directory: {
    menuId: "learning-paths",
    logo: { iconKey: "ClipboardCheck", tone: "accent" },
    displayName: { en: "Learning", de: "Lernen", vi: "Đào tạo" },
    category: "operations",
  },
  menu: [
    {
      id: "learning-paths",
      scope: "web",
      section: "team",
      labelKey: "nav.learningPaths",
      defaultLabel: "Training paths",
      route: "/learning/paths",
      icon: "ClipboardCheck",
      order: 11,
      requiresPermissions: ["learning.paths.read"],
      requiresCapabilities: ["learning.paths"],
    },
  ],
};
