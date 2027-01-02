import type { WorkspaceNavigationGroup } from "@corely/contracts";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { settingsDestinations } from "../modules/settings/settings-navigation";
import { resolveBackofficeNavigation } from "./backoffice-navigation";

const groups: WorkspaceNavigationGroup[] = [
  "accounting",
  "ai-copilot",
  "assets",
  "booking",
  "catalog",
  "cash-management",
  "classes",
  "cms",
  "coaching-engagements",
  "crm",
  "expenses",
  "forms",
  "helpdesk",
  "hiring",
  "initiatives",
  "import",
  "invoices",
  "issues",
  "parties",
  "people",
  "portfolio",
  "purchasing",
  "rentals",
  "sales",
  "shifts",
  "time",
  "sign",
  "tasks",
  "tax",
  "team-meetings",
  "website",
].map((id, order) => ({ id, order, labelKey: id, defaultLabel: id, items: [] }));

describe("Backoffice app navigation", () => {
  it.each([
    ["/accounting", "accounting"],
    ["/accounting/setup", "accounting"],
    ["/accounting/journal-entries/entry", "accounting"],
    ["/equipment", "assets"],
    ["/equipment/custody", "assets"],
    ["/equipment/mine", "assets"],
    ["/hiring", "hiring"],
    ["/hiring/opening", "hiring"],
    ["/initiatives", "initiatives"],
    ["/initiatives/initiative", "initiatives"],
    ["/shifts/me", "shifts"],
    ["/shifts/rosters/period", "shifts"],
    ["/time/me", "time"],
    ["/time/exports", "time"],
    ["/sign", "sign"],
    ["/sign/settings", "sign"],
    ["/sign/templates", "sign"],
    ["/sign/templates/template/edit", "sign"],
    ["/sign/requests/new", "sign"],
    ["/sign/requests/request", "sign"],
    ["/invoices", "invoices"],
    ["/Invoices/new", "invoices"],
    ["/sales/invoices/draft/edit", "invoices"],
    ["/Sales/Invoices/draft/edit", "invoices"],
    ["/audit", "invoices"],
    ["/expenses/draft/edit", "expenses"],
    ["/crm/deals", "crm"],
    ["/settings/engagement/templates", "crm"],
    ["/tasks/templates", "tasks"],
    ["/people/staff/profile/lifecycle", "people"],
    ["/booking/resources", "booking"],
    ["/openbuk/app", "booking"],
    ["/assistant/t/thread", "ai-copilot"],
    ["/cash/settings", "cash-management"],
    ["/cash-registers/register/daily-close", "cash-management"],
    ["/catalog/items/product/edit", "catalog"],
    ["/dashboard/teacher", "classes"],
    ["/class-groups/group/edit", "classes"],
    ["/classes/cohorts/group", "classes"],
    ["/programs/program/edit", "classes"],
    ["/students/student/edit", "classes"],
    ["/sessions/session", "classes"],
    ["/billing", "classes"],
    ["/cms/posts/post/edit", "cms"],
    ["/coaching/offers/offer/edit", "coaching-engagements"],
    ["/forms/new", "forms"],
    ["/support", "helpdesk"],
    ["/support/tickets/ticket", "helpdesk"],
    ["/support/queue", "helpdesk"],
    ["/import/shipments/shipment", "import"],
    ["/issues/issue", "issues"],
    ["/customers/customer/edit", "parties"],
    ["/suppliers/new", "parties"],
    ["/portfolio/projects/project/edit", "portfolio"],
    ["/purchasing/vendor-bills/bill/pay", "purchasing"],
    ["/rentals/properties/property/edit", "rentals"],
    ["/sales/orders/order/edit", "sales"],
    ["/tax/annual/2026/t/thread", "tax"],
    ["/income-statement/payslip/2026/main-partner", "tax"],
    ["/income-statement/child/2026", "tax"],
    ["/taxes", "tax"],
    ["/settings/tax", "tax"],
    ["/team-meetings", "team-meetings"],
    ["/team-meetings/new", "team-meetings"],
    ["/team-meetings/decisions", "team-meetings"],
    ["/team-meetings/meeting", "team-meetings"],
    ["/website/pages/page/edit", "website"],
  ])("selects the owning app group for %s", (pathname, appId) => {
    expect(resolveBackofficeNavigation(pathname, groups)).toEqual({
      groups: groups.filter((group) => group.id === appId),
      scope: "app",
    });
  });

  it.each([
    "/invoices/public/invitation",
    "/Invoices/Public/invitation",
    "/crm-tools",
    "/signature",
    "/openbuk",
  ])("keeps workspace navigation on %s", (pathname) => {
    const navigation = resolveBackofficeNavigation(pathname, groups);
    expect(navigation.groups).toBe(groups);
    expect(navigation.scope).toBe("workspace");
  });

  it.each([
    ["pos", "/cash/registers/register"],
    ["pos", "/cash-registers/register"],
    ["pos", "/restaurant/kitchen-queue"],
    ["pos", "/pos/catalog"],
    ["pos", "/inventory/stock"],
  ] as const)("keeps the %s host's menu on %s", (surface, pathname) => {
    expect(resolveBackofficeNavigation(pathname, groups, surface)).toEqual({
      groups,
      scope: "workspace",
    });
  });

  it.each([
    ["platform", "/crm/deals"],
    ["platform", "/crm/accounts/account"],
    ["platform", "/crm"],
    ["crm", "/crm/deals"],
    ["crm", "/customers/customer"],
  ] as const)("shows only CRM entries on %s at %s", (surface, path) => {
    const item = (id: string, route: string) => ({
      id,
      route,
      label: id,
      section: id,
      icon: "Users",
      order: 1,
    });
    const focused = groups.map((group) =>
      group.id === "parties"
        ? { ...group, items: [item("clients", "/customers"), item("suppliers", "/suppliers")] }
        : group
    );
    const result = resolveBackofficeNavigation(path, focused, surface);
    expect(result.scope).toBe("app");
    expect(result.groups.map(({ id }) => id)).toEqual(["crm"]);
    expect(focused.find(({ id }) => id === "parties")?.items).toHaveLength(2);
  });

  it.each([
    "/dashboard",
    "/apps",
    "/settings",
    "/settings/workspace",
    "/settings/payment-methods",
    "/settings/members",
    "/settings/roles/admin/permissions",
    "/settings/classes",
    "/settings/custom-attributes/dimensions",
    "/settings/platform/menu",
    "/freelancer/settings",
    "/notifications",
    "/notifications/send",
    "/cash/billing",
    "/inventory/stock",
    "/pos/admin/registers",
    "/restaurant/kitchen-queue",
  ])("keeps general links on %s", (pathname) => {
    const item = (id: string, route: string) => ({
      id,
      route,
      label: id,
      icon: "Settings",
      section: "test",
      order: 1,
    });
    const group = (id: string, items: WorkspaceNavigationGroup["items"]) => ({
      id,
      items,
      labelKey: id,
      defaultLabel: id,
      order: 1,
    });

    const navigation = resolveBackofficeNavigation(pathname, [
      group("core", [item("dashboard", "/dashboard")]),
      group("cash-management", [
        item("cash-billing", "/cash/billing"),
        item("cash-settings", "/cash/settings"),
      ]),
      group("invoices", [item("invoices", "/invoices")]),
      group("classes", [item("class-billing", "/billing")]),
    ]);

    expect(navigation.scope).toBe("general");
    expect(navigation.groups.flatMap((entry) => entry.items.map((link) => link.route))).toEqual([
      "/dashboard",
      "/cash/billing",
      "/settings",
    ]);
  });

  it.each(["/directory/restaurants", "/directory/restaurants/id/edit", "/settings/tenants"])(
    "shows the general menu on the host administration page %s",
    (pathname) => {
      const item = { label: "x", icon: "X", section: "x", order: 1 };
      const withItems = groups.map((group) => ({
        ...group,
        items: [{ ...item, id: group.id, route: `/${group.id}` }],
      }));
      const platform = {
        ...groups[0],
        id: "platform",
        items: [{ ...item, id: "platform-settings", route: "/settings/platform" }],
      };
      const navigation = resolveBackofficeNavigation(pathname, [...withItems, platform]);
      expect(navigation.scope).toBe("host");
      expect(navigation.groups.flatMap(({ items }) => items.map(({ route }) => route))).toEqual([
        "/settings/platform",
        "/settings",
      ]);
    }
  );

  it("never falls back to every app's menu on a route from an app manifest", () => {
    const modules = resolve(__dirname, "../../../../services/api/src/modules");
    const routes = readdirSync(modules, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) =>
        readdirSync(resolve(modules, entry.name))
          .filter((file) => file.endsWith(".manifest.ts"))
          .map((file) => readFileSync(resolve(modules, entry.name, file), "utf8"))
      )
      .flatMap((source) =>
        [...source.matchAll(/^\s*route: "([^"]+)"/gm)].map(([, route]) => route)
      );
    expect(routes).toContain("/tasks");
    expect(
      routes.filter((route) => resolveBackofficeNavigation(route, groups).scope === "workspace")
    ).toEqual([]);
  });

  it("does not add menu entries the workspace did not grant", () => {
    expect(
      resolveBackofficeNavigation(
        "/sign/requests",
        groups.filter(({ id }) => id !== "sign")
      )
    ).toEqual({
      groups: [],
      scope: "app",
    });
  });

  it.each(["/settings/workspace", "/settings/tenants", "/openbuk"])(
    "shows one Settings entry on %s when the workspace menu already has settings links",
    (path) => {
      const group: WorkspaceNavigationGroup = {
        id: "workspaces",
        labelKey: "nav.groups.workspaces",
        defaultLabel: "Workspaces",
        order: 90,
        items: [
          {
            id: "workspace-settings",
            route: "/settings/workspace",
            label: "Workspace Settings",
            icon: "Building",
            section: "workspace",
            order: 90,
          },
          {
            id: "profile-settings",
            route: "/settings",
            label: "Account & Profile",
            labelKey: "nav.profile",
            icon: "User",
            section: "profile",
            order: 95,
          },
        ],
      };

      const navigation = resolveBackofficeNavigation(path, [group]);
      expect(navigation.groups[0].items).toEqual([
        expect.objectContaining({ route: "/settings", labelKey: "nav.settings", exact: true }),
      ]);
      expect(group.items).toHaveLength(2);
    }
  );

  it("offers workspace settings only when a workspace is active", () => {
    expect(settingsDestinations(false).map(({ to }) => to)).toEqual(["/settings#my-account"]);
    expect(settingsDestinations(true).map(({ to }) => to)).toEqual([
      "/settings#my-account",
      "/settings/workspace",
    ]);
  });
});
