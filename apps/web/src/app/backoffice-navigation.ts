import type {
  SurfaceId,
  WorkspaceNavigationGroup,
  WorkspaceNavigationItem,
} from "@corely/contracts";
import { matchPath } from "react-router-dom";
import {
  settingsOverviewPath,
  workspaceSettingsPath,
} from "../modules/settings/settings-navigation";
import { isLegacyInvoiceEntry } from "./router/legacy-invoice-observation";

// Group IDs are the app IDs emitted by the workspace menu API. Every app with Backoffice pages needs
// an entry: on a route that is not listed the sidebar falls back to the menus of all apps.
const appRoutes = {
  accounting: ["/accounting/*"],
  "ai-copilot": ["/assistant/*", "/copilot"],
  assets: ["/equipment/*"],
  booking: ["/booking/*", "/openbuk/app/*"],
  budgets: ["/budgets/*"],
  catalog: ["/catalog/*"],
  "cash-management": ["/cash/*", "/cash-registers/*"],
  classes: [
    "/dashboard/teacher",
    "/billing",
    "/classes/*",
    "/class-groups/*",
    "/programs/*",
    "/sessions/*",
    "/students/*",
  ],
  cms: ["/cms/posts/*", "/cms/comments"],
  "coaching-engagements": ["/coaching/*"],
  crm: ["/crm/*", "/settings/engagement/templates"],
  expenses: ["/expenses/*"],
  forms: ["/forms/*"],
  helpdesk: ["/support/*"],
  hiring: ["/hiring/*"],
  initiatives: ["/initiatives/*"],
  import: ["/import/*"],
  invoices: ["/audit", "/invoices/time"],
  issues: ["/issues/*"],
  knowledge: ["/knowledge/*"],
  learning: ["/learning/*"],
  parties: ["/customers/*", "/suppliers/*"],
  people: ["/people/*"],
  portfolio: ["/portfolio/*"],
  purchasing: ["/purchasing/*"],
  rentals: ["/rentals/*"],
  requests: ["/requests/*"],
  sales: ["/sales/quotes/*", "/sales/orders/*", "/sales/settings", "/sales/copilot"],
  shifts: ["/shifts/*"],
  sign: ["/sign/*"],
  tasks: ["/tasks/*"],
  "team-meetings": ["/team-meetings/*"],
  tax: ["/tax/*", "/taxes", "/settings/tax", "/income-statement/*"],
  time: ["/time/*"],
  website: ["/website/*"],
} as const;

// Host administration adds its own links to the general menu.
const hostRoutes = ["/directory/*", "/settings/tenants/*"] as const;

const generalRoutes = [
  "/dashboard",
  "/today",
  "/apps",
  settingsOverviewPath,
  `${workspaceSettingsPath}/*`,
  "/settings/payment-methods/*",
  "/settings/members/*",
  "/settings/roles/*",
  "/settings/classes",
  "/settings/custom-attributes/*",
  "/settings/platform/*",
  "/freelancer/settings",
  "/notifications/*",
  "/cash/billing",
  // Pages without an app menu on this surface. The POS surface keeps its own menu for them.
  "/inventory/*",
  "/pos/*",
  "/restaurant/*",
] as const;

const generalGroupIds = new Set(["core", "workspaces", "platform", "billing"]);

const settingsOverview: WorkspaceNavigationItem = {
  id: "profile-settings",
  section: "profile",
  label: "Settings",
  labelKey: "nav.settings",
  route: settingsOverviewPath,
  icon: "Settings",
  order: 95,
  exact: true,
};

function isSettingsEntry(item: WorkspaceNavigationItem) {
  return item.route === settingsOverviewPath || item.route === workspaceSettingsPath;
}

function resolveAppId(pathname: string) {
  if (isLegacyInvoiceEntry(pathname)) {
    return "invoices";
  }

  return Object.entries(appRoutes).find(([, routes]) =>
    routes.some((route) => matchPath(route, pathname))
  )?.[0];
}

export function isCrmNavigationContext(pathname: string, surfaceId: SurfaceId = "platform") {
  return surfaceId === "crm" || appRoutes.crm.some((route) => matchPath(route, pathname));
}

export function resolveBackofficeNavigation(
  pathname: string,
  groups: WorkspaceNavigationGroup[],
  surfaceId: SurfaceId = "platform"
) {
  const appId = resolveAppId(pathname);
  if (isCrmNavigationContext(pathname, surfaceId)) {
    return { groups: groups.filter((group) => group.id === "crm"), scope: "app" as const };
  }
  if (surfaceId === "pos" && !matchPath("/cash/billing", pathname)) {
    return { groups, scope: "workspace" as const };
  }

  const isHostRoute = hostRoutes.some((route) => matchPath(route, pathname));
  // Subscription billing uses the general sidebar even though its URL is under Cash.
  if (isHostRoute || generalRoutes.some((route) => matchPath(route, pathname))) {
    const generalItems = groups.flatMap((group) =>
      generalGroupIds.has(group.id)
        ? group.items
        : group.items.filter((item) => group.id === "cash-management" && item.id === "cash-billing")
    );
    const existingSettings = generalItems.find((item) => item.route === settingsOverviewPath);
    // Workspace is shown as a child of the Settings overview in the Backoffice sidebar.
    const items =
      surfaceId === "platform"
        ? generalItems.filter((item) => !isSettingsEntry(item))
        : generalItems;
    if (surfaceId === "platform" || !existingSettings) {
      items.push({ ...existingSettings, ...settingsOverview });
    }

    return {
      groups: [{ id: "core", labelKey: "nav.groups.core", defaultLabel: "Core", order: 1, items }],
      scope: isHostRoute ? ("host" as const) : ("general" as const),
    };
  }

  if (appId) {
    return { groups: groups.filter((group) => group.id === appId), scope: "app" as const };
  }

  const settingsGroup =
    groups.find((group) => group.items.some((item) => item.route === settingsOverviewPath)) ??
    groups.find((group) => group.items.some(isSettingsEntry));
  if (surfaceId === "platform" && settingsGroup) {
    return {
      groups: groups.map((group) => {
        const items = group.items.filter((item) => !isSettingsEntry(item));
        if (group === settingsGroup) {
          const existingSettings = group.items.find((item) => item.route === settingsOverviewPath);
          items.push({ ...existingSettings, ...settingsOverview });
        }
        return { ...group, items };
      }),
      scope: "workspace" as const,
    };
  }

  return { groups, scope: "workspace" as const };
}
