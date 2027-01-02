import type { AppManifest } from "@corely/contracts";

/**
 * Corely Learning: training paths made of published Knowledge procedures and approved links,
 * assigned to staff with a record of what they completed.
 * Not course authoring, not grading, and not the `classes` education vertical. Disabled by
 * default while demand remains unvalidated (see docs/products/corely/learning.md).
 */
export const learningAppManifest: AppManifest = {
  appId: "learning",
  name: "Learning",
  tier: 1,
  version: "1.0.0",
  description: "Training paths, assignments and completion records",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["learning.paths", "learning.assignments"],
  permissions: [
    "learning.paths.read",
    "learning.paths.manage",
    "learning.own.read",
    "learning.own.attest",
    "learning.records.read",
    "learning.records.manage",
  ],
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
    {
      id: "learning-my-training",
      scope: "web",
      section: "team",
      labelKey: "nav.learningMine",
      defaultLabel: "My training",
      route: "/learning/my",
      icon: "ClipboardCheck",
      order: 12,
      requiresPermissions: ["learning.own.read"],
      requiresCapabilities: ["learning.assignments"],
    },
    {
      id: "learning-records",
      scope: "web",
      section: "team",
      labelKey: "nav.learningRecords",
      defaultLabel: "Training records",
      route: "/learning/records",
      icon: "ClipboardCheck",
      order: 13,
      // A training owner sees every record without the manager's permission.
      accessAnyOf: [
        { permission: "learning.records.read" },
        { permission: "learning.records.manage" },
      ],
      requiresCapabilities: ["learning.assignments"],
    },
    {
      id: "learning-overview",
      scope: "web",
      section: "team",
      labelKey: "nav.learningOverview",
      defaultLabel: "Training overview",
      route: "/learning/overview",
      icon: "ClipboardCheck",
      order: 14,
      accessAnyOf: [
        { permission: "learning.records.read" },
        { permission: "learning.records.manage" },
      ],
      requiresCapabilities: ["learning.assignments"],
    },
  ],
};
