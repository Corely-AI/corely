import type { AppManifest } from "@corely/contracts";
import { accountingPermissions } from "./accounting.permissions";

export const ACCOUNTING_APP_ID = "accounting";

export const accountingAppManifest: AppManifest = {
  appId: ACCOUNTING_APP_ID,
  name: "Accounting",
  tier: 3,
  version: "1.0.0",
  description: "Maintain the chart of accounts, journals, and financial reports",
  allowedSurfaces: ["platform"],
  dependencies: [],
  capabilities: ["accounting.ledger"],
  permissions: Object.values(accountingPermissions),
  entitlement: {
    enabledFeatureKey: "app.accounting.enabled",
    defaultEnabled: false,
  },
  directory: {
    menuId: "accounting",
    displayName: { en: "Accounting", de: "Buchhaltung", vi: "Kế toán" },
    logo: { iconKey: "BookOpen", tone: "primary" },
    category: "finance",
  },
  menu: [
    {
      id: "accounting",
      scope: "web",
      section: "finance",
      labelKey: "nav.accounting",
      defaultLabel: "Accounting",
      route: "/accounting",
      icon: "BookOpen",
      order: 30,
      requiresPermissions: [accountingPermissions.read],
    },
  ],
};
