import type { AppManifest } from "@corely/contracts";

/**
 * Invoices App Manifest
 * Defines the invoices module as an installable app
 */
export const invoicesAppManifest: AppManifest = {
  appId: "invoices",
  directory: {
    menuId: "invoices",
    logo: { iconKey: "FileText", tone: "primary" },
    displayName: { en: "Invoice", de: "Rechnungen", vi: "Hóa đơn" },
    category: "finance",
  },
  launch: {
    launchId: "invoice",
    surfaceId: "platform",
    displayName: { en: "Invoice", de: "Rechnungen", vi: "Hóa đơn" },
    category: "finance",
    iconKey: "FileText",
    availability: "coming-soon",
  },
  name: "Invoices",
  tier: 1,
  version: "1.0.0",
  description: "Create, manage, and send invoices to customers",
  dependencies: ["parties"], // Invoices depend on the parties module
  allowedSurfaces: ["platform"],
  capabilities: ["invoices.create", "invoices.send", "invoices.pdf", "invoices.recurring"],
  permissions: [
    "invoices.read",
    "invoices.write",
    "invoices.delete",
    "invoices.send",
    "invoices.finalize",
  ],
  entitlement: {
    enabledFeatureKey: "app.invoices.enabled",
    defaultEnabled: true,
  },
  menu: [
    {
      id: "invoices",
      scope: "web",
      section: "invoices",
      labelKey: "nav.invoices",
      defaultLabel: "Invoices",
      route: "/invoices",
      icon: "FileText",
      order: 10,
      requiresPermissions: ["sales.invoices.read"],
    },
    {
      id: "invoice-time",
      scope: "web",
      section: "invoices",
      labelKey: "invoiceTime.title",
      defaultLabel: "Time",
      route: "/invoices/time",
      icon: "Clock",
      order: 20,
      requiresPermissions: ["sales.invoices.manage"],
    },
  ],
};
