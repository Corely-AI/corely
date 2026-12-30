import {
  HELPDESK_APP_ID,
  CustomerSupportPermissions,
  HelpdeskPermissions,
  type AppManifest,
} from "@corely/contracts";

/**
 * Corely Helpdesk: one internal IT support queue. Tickets are stored by the Issues owner; this
 * manifest only adds the app switch, permissions and menu. Disabled by default while pilot
 * demand remains unvalidated (see p2-promotion-criteria).
 */
export const helpdeskAppManifest: AppManifest = {
  appId: HELPDESK_APP_ID,
  name: "Helpdesk",
  tier: 1,
  version: "1.0.0",
  description: "Internal IT support and an optional separate customer support queue",
  dependencies: [],
  allowedSurfaces: ["platform"],
  capabilities: ["helpdesk.tickets"],
  permissions: [
    ...Object.values(HelpdeskPermissions),
    ...Object.values(CustomerSupportPermissions),
  ],
  entitlement: { enabledFeatureKey: "app.helpdesk.enabled", defaultEnabled: false },
  directory: {
    menuId: "support-tickets",
    logo: { iconKey: "LifeBuoy", tone: "accent" },
    displayName: { en: "Helpdesk", de: "Helpdesk", vi: "Hỗ trợ nội bộ" },
    category: "operations",
  },
  menu: [
    {
      id: "support-tickets",
      scope: "web",
      section: "team",
      labelKey: "nav.supportTickets",
      defaultLabel: "IT support",
      route: "/support",
      icon: "LifeBuoy",
      order: 8,
      requiresPermissions: [HelpdeskPermissions.ownRead],
      requiresCapabilities: ["helpdesk.tickets"],
    },
    {
      id: "support-queue",
      scope: "web",
      section: "team",
      labelKey: "nav.supportQueue",
      defaultLabel: "Support queue",
      route: "/support/queue",
      icon: "Inbox",
      order: 9,
      requiresPermissions: [HelpdeskPermissions.queueManage],
      requiresCapabilities: ["helpdesk.tickets"],
    },
    {
      id: "customer-support",
      scope: "web",
      section: "team",
      labelKey: "nav.customerSupport",
      defaultLabel: "Customer support",
      route: "/support/customers",
      icon: "MessagesSquare",
      order: 10,
      requiresPermissions: [CustomerSupportPermissions.manage],
      requiresCapabilities: ["helpdesk.tickets"],
    },
  ],
};
