import { BudgetPermissions, type AppManifest } from "@corely/contracts";

export const budgetsAppManifest: AppManifest = {
  appId: "budgets",
  name: "Budgets",
  tier: 3,
  version: "1.0.0",
  description: "Versioned operational spending plans",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["budgets.plans"],
  permissions: Object.values(BudgetPermissions),
  entitlement: { enabledFeatureKey: "app.budgets.enabled", defaultEnabled: false },
  directory: {
    menuId: "budgets",
    logo: { iconKey: "Wallet", tone: "accent" },
    displayName: { en: "Budgets", de: "Budgets", vi: "Ngân sách" },
    category: "finance",
  },
  menu: [
    {
      id: "budgets",
      scope: "web",
      section: "expenses",
      labelKey: "nav.budgets",
      defaultLabel: "Budgets",
      route: "/budgets",
      icon: "Wallet",
      order: 10,
      requiresPermissions: [BudgetPermissions.read],
      requiresCapabilities: ["budgets.plans"],
    },
  ],
};
