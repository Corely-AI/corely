import { expensesAppManifest } from "../../expenses/expenses.manifest";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { AppManifest, MenuContribution } from "@corely/contracts";
import { MenuBuilderService } from "../application/services/menu-builder.service";
import { TenantEntitlementService } from "../application/services/tenant-entitlement.service";
import { TenantEntitlement } from "../domain/entitlement.aggregate";
import type { AppRegistryPort } from "../application/ports/app-registry.port";
import type { TenantMenuOverrideRepositoryPort } from "../application/ports/tenant-menu-override-repository.port";
import { crmAppManifest } from "../../crm/crm.manifest";

const createMenuItem = (overrides: Partial<MenuContribution>): MenuContribution => ({
  id: "item-1",
  scope: "web",
  section: "general",
  labelKey: "nav.item1",
  defaultLabel: "Item 1",
  route: "/item-1",
  icon: "Square",
  order: 10,
  ...overrides,
});

const createManifest = (appId: string, menu: MenuContribution[]): AppManifest => ({
  appId,
  name: appId,
  tier: 1,
  version: "1.0.0",
  dependencies: [],
  capabilities: [],
  permissions: [],
  menu,
});

describe("MenuBuilderService", () => {
  let service: MenuBuilderService;
  let appRegistry: AppRegistryPort;
  let entitlementService: TenantEntitlementService;
  let menuOverrideRepo: TenantMenuOverrideRepositoryPort;
  let manifests: Record<string, AppManifest>;

  beforeEach(() => {
    manifests = {};

    appRegistry = {
      get: vi.fn((appId: string) => manifests[appId]),
      list: vi.fn(() => Object.values(manifests)),
      findByCapability: vi.fn(() => []),
      has: vi.fn((appId: string) => Boolean(manifests[appId])),
    };

    entitlementService = {
      getTenantEntitlement: vi.fn(),
    } as unknown as TenantEntitlementService;

    menuOverrideRepo = {
      findByTenantAndScope: vi.fn(async () => null),
      upsert: vi.fn(),
      delete: vi.fn(),
    };

    service = new MenuBuilderService(appRegistry, entitlementService, menuOverrideRepo);
  });

  it.each([
    { people: false, permissions: ["expenses.read"], expected: true },
    { people: true, permissions: ["expenses.claims.submit"], expected: true },
    { people: true, permissions: ["expenses.claims.review"], expected: true },
    { people: true, permissions: ["expenses.claims.bookkeeping"], expected: true },
    { people: false, permissions: ["expenses.claims.review"], expected: false },
    { people: true, permissions: [], expected: false },
  ])(
    "exposes the finance inbox for eligible Expenses and claims roles ($permissions, People: $people)",
    async ({ people, permissions, expected }) => {
      manifests.expenses = expensesAppManifest;
      const apps = new Set(people ? ["expenses", "people"] : ["expenses"]);
      const menu = await service.build({
        tenantId: "tenant-1",
        userId: "user-1",
        permissions: new Set(permissions),
        scope: "web",
        surfaceId: "platform",
        entitlement: new TenantEntitlement("tenant-1", apps, new Set()),
      });
      expect(menu.items.filter(({ route }) => route === "/expenses/finance-inbox")).toHaveLength(
        expected ? 1 : 0
      );
    }
  );

  it("hides group when app is not enabled for tenant", async () => {
    manifests["invoices"] = createManifest("invoices", [createMenuItem({ id: "invoices" })]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(["sales.invoices.read"]),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups).toEqual([]);
    expect(result.items).toEqual([]);
  });

  it("hides group when app has no staff web menu items", async () => {
    manifests["portal"] = createManifest("portal", []);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["portal"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups).toEqual([]);
  });

  it("hides items from entitlement-disabled apps", async () => {
    manifests["core"] = createManifest("core", [
      createMenuItem({ id: "dashboard", route: "/dashboard" }),
    ]);
    manifests["expenses"] = createManifest("expenses", [
      createMenuItem({ id: "expenses", route: "/expenses" }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["core"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups.map((group) => group.appId)).toEqual(["core"]);
    expect(result.items.map((item) => item.id)).toEqual(["dashboard"]);
  });

  it("hides items when required permissions are missing", async () => {
    manifests["classes"] = createManifest("classes", [
      createMenuItem({
        id: "classes-groups",
        route: "/class-groups",
        requiresPermissions: ["classes.read"],
      }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["classes"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups).toEqual([]);
    expect(result.items).toEqual([]);
  });

  it("shows POS admin registers only on the POS surface with the read permission", async () => {
    manifests["pos-admin"] = {
      ...createManifest("pos-admin", [
        createMenuItem({
          id: "pos-admin-registers",
          route: "/pos/admin/registers",
          requiresPermissions: ["pos.registers.read"],
        }),
      ]),
      allowedSurfaces: ["pos"],
      permissions: ["pos.registers.read", "pos.registers.manage"],
    };
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["pos-admin"]), new Set())
    );

    const withoutPermission = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "pos",
      verticalId: "restaurant",
    });

    const withPermission = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(["pos.registers.read"]),
      scope: "web",
      surfaceId: "pos",
      verticalId: "restaurant",
    });

    const wrongSurface = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(["pos.registers.read"]),
      scope: "web",
      surfaceId: "platform",
    });

    expect(withoutPermission.items).toEqual([]);
    expect(withPermission.items.map((item) => item.id)).toEqual(["pos-admin-registers"]);
    expect(wrongSurface.items).toEqual([]);
  });

  it("hides platform menu for normal users without host platform permission", async () => {
    manifests["platform"] = createManifest("platform", [
      createMenuItem({
        id: "platform-settings",
        route: "/settings/platform",
        requiresPermissions: ["platform.apps.manage"],
      }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["platform"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups).toEqual([]);
    expect(result.items).toEqual([]);
  });

  it("shows import shipments when capability and permission requirements pass", async () => {
    manifests["import"] = createManifest("import", [
      createMenuItem({
        id: "import-shipments",
        route: "/import/shipments",
        requiresCapabilities: ["import.basic"],
        requiresPermissions: ["import.shipments.read"],
      }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["import"]), new Set(["import.basic"]))
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(["import.shipments.read"]),
      scope: "web",
      surfaceId: "platform",
      capabilityFilter: new Set(["import.basic"]),
      capabilityKeys: new Set(["import.basic"]),
    });

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].appId).toBe("import");
    expect(result.items.map((item) => item.id)).toEqual(["import-shipments"]);
  });

  it("hides import shipments when workspace capability is disabled", async () => {
    manifests["import"] = createManifest("import", [
      createMenuItem({
        id: "import-shipments",
        route: "/import/shipments",
        requiresCapabilities: ["import.basic"],
        requiresPermissions: ["import.shipments.read"],
      }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["import"]), new Set(["import.basic"]))
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(["import.shipments.read"]),
      scope: "web",
      surfaceId: "platform",
      capabilityFilter: new Set(),
      capabilityKeys: new Set(["import.basic"]),
    });

    expect(result.groups).toEqual([]);
    expect(result.items).toEqual([]);
  });

  it("hides apps that are not allowed on the active surface", async () => {
    manifests["crm"] = {
      ...createManifest("crm", [createMenuItem({ id: "crm-dashboard", route: "/crm" })]),
      allowedSurfaces: ["platform", "crm"],
    };
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["crm"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "pos",
    });

    expect(result.groups).toEqual([]);
    expect(result.items).toEqual([]);
  });

  it("filters POS vertical-only apps when the workspace vertical does not match", async () => {
    manifests["restaurant"] = {
      ...createManifest("restaurant", [createMenuItem({ id: "restaurant-floor" })]),
      allowedSurfaces: ["pos"],
      allowedVerticals: ["restaurant"],
    };
    manifests["nails"] = {
      ...createManifest("nails", [createMenuItem({ id: "nails-service-board" })]),
      allowedSurfaces: ["pos"],
      allowedVerticals: ["nails"],
    };
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["restaurant", "nails"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "pos",
      verticalId: "restaurant",
    });

    expect(result.items.map((item) => item.id)).toEqual(["restaurant-floor"]);
  });

  it("hides menu items whose surface restriction excludes the current host", async () => {
    manifests["crm"] = createManifest("crm", [
      createMenuItem({
        id: "crm-dashboard",
        route: "/crm",
      }),
      createMenuItem({
        id: "crm-assistant",
        route: "/assistant",
        allowedSurfaces: ["crm"],
      }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["crm"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.items.map((item) => item.id)).toEqual(["crm-dashboard"]);
  });

  it("excludes platform-only dashboard items on the POS surface", async () => {
    manifests["core"] = {
      ...createManifest("core", [createMenuItem({ id: "dashboard", route: "/dashboard" })]),
      allowedSurfaces: ["platform"],
    };
    manifests["cash-management"] = {
      ...createManifest("cash-management", [
        createMenuItem({ id: "cash-management", route: "/cash/registers" }),
      ]),
      allowedSurfaces: ["platform", "pos"],
    };
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["core", "cash-management"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "pos",
    });

    expect(result.groups.map((group) => group.appId)).toEqual(["cash-management"]);
    expect(result.items.map((item) => item.id)).toEqual(["cash-management"]);
  });

  it("sorts settings items last within each app group", async () => {
    manifests["sales"] = createManifest("sales", [
      createMenuItem({
        id: "sales-settings",
        labelKey: "nav.salesSettings",
        defaultLabel: "Settings",
        route: "/sales/settings",
        order: 1,
      }),
      createMenuItem({
        id: "sales-home",
        labelKey: "nav.salesHome",
        defaultLabel: "Home",
        route: "/sales/home",
        order: 100,
      }),
      createMenuItem({
        id: "sales-analytics",
        labelKey: "nav.salesAnalytics",
        defaultLabel: "Analytics",
        route: "/sales/analytics",
        order: 100,
      }),
    ]);
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["sales"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].items.map((item) => item.id)).toEqual([
      "sales-analytics",
      "sales-home",
      "sales-settings",
    ]);
  });

  it("orders workspaces group last", async () => {
    manifests["core"] = {
      ...createManifest("core", [createMenuItem({ id: "dashboard", route: "/dashboard" })]),
      name: "Core",
      tier: 0,
    };
    manifests["workspaces"] = {
      ...createManifest("workspaces", [
        createMenuItem({ id: "workspace-settings", route: "/settings/workspace" }),
      ]),
      name: "Workspaces",
      tier: 0,
    };
    manifests["expenses"] = {
      ...createManifest("expenses", [createMenuItem({ id: "expenses", route: "/expenses" })]),
      name: "Expenses",
      tier: 1,
    };
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["core", "workspaces", "expenses"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(),
      scope: "web",
      surfaceId: "platform",
    });

    expect(result.groups.map((group) => group.appId)).toEqual(["core", "expenses", "workspaces"]);
  });

  it("keeps each CRM menu section together, with settings last", async () => {
    manifests["crm"] = crmAppManifest;
    vi.mocked(entitlementService.getTenantEntitlement).mockResolvedValue(
      new TenantEntitlement("tenant-1", new Set(["crm", "ai-copilot"]), new Set())
    );

    const result = await service.build({
      tenantId: "tenant-1",
      userId: "user-1",
      permissions: new Set(crmAppManifest.menu.flatMap((item) => item.requiresPermissions ?? [])),
      scope: "web",
      surfaceId: "crm",
    });

    expect(result.items.map((item) => `${item.section}/${item.id}`)).toEqual([
      "crm/crm-dashboard",
      "crm/crm-search",
      "crm/crm-favorites",
      "crm/crm-assistant",
      "crm-pipeline/crm-leads",
      "crm-pipeline/crm-deals",
      "crm-pipeline/crm-activities",
      "crm-pipeline/crm-calendar",
      "crm-contacts/crm-people",
      "crm-contacts/crm-companies",
      "crm-contacts/crm-segments",
      "crm-outreach/crm-mail",
      "crm-outreach/crm-sequences",
      "crm-outreach/crm-mail-batches",
      "crm-outreach/crm-suppressions",
      "crm-data/crm-reports",
      "crm-data/crm-imports",
      "crm-data/crm-exports",
      "crm-settings/crm-email-settings",
      "crm-settings/crm-templates-settings",
    ]);
    expect(new Set(result.items.map((item) => item.order)).size).toBe(result.items.length);
  });
});
