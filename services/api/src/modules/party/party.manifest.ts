import type { AppManifest } from "@corely/contracts";

export const partyAppManifest: AppManifest = {
  appId: "parties",
  directory: {
    menuId: "clients",
    logo: { iconKey: "UsersRound", tone: "primary" },
    displayName: { en: "Customers", de: "Kunden", vi: "Khách hàng" },
    description: {
      en: "Keep customer information organized across your business apps.",
      de: "Kundeninformationen in allen Geschäftsanwendungen übersichtlich verwalten.",
      vi: "Quản lý thông tin khách hàng trên các ứng dụng kinh doanh.",
    },
    category: "sales",
  },
  name: "Customers",
  tier: 1,
  version: "1.0.0",
  description: "Keep customer information organized across your business apps.",
  dependencies: [],
  allowedSurfaces: ["platform", "crm"],
  capabilities: [],
  permissions: ["party.customers.read", "party.customers.manage", "party.identities.merge"],
  entitlement: {
    defaultEnabled: true,
  },
  menu: [
    {
      id: "clients",
      scope: "web",
      section: "clients",
      labelKey: "nav.customers",
      defaultLabel: "Customers",
      route: "/customers",
      icon: "UsersRound",
      order: 30,
      requiresPermissions: ["party.customers.read"],
    },
    {
      id: "suppliers",
      scope: "web",
      section: "suppliers",
      labelKey: "nav.suppliers",
      defaultLabel: "Suppliers",
      route: "/suppliers",
      icon: "Building2",
      allowedSurfaces: ["platform"],
      order: 31,
      requiresPermissions: ["party.customers.read"],
    },
  ],
};
