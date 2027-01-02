import React from "react";
import {
  cleanup,
  fireEvent,
  render as testingRender,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppSidebar } from "./AppSidebar";
import { AppShell } from "./AppShell";

let navigationGroupsState = [
  {
    id: "tax",
    defaultLabel: "Tax",
    items: [
      {
        id: "tax-filings",
        label: "Filings",
        route: "/tax/filings",
        icon: "Files",
      },
      {
        id: "tax-payments",
        label: "Payments",
        route: "/tax/payments",
        icon: "CreditCard",
      },
    ],
  },
];
let surfaceIdState = "platform";
let tenantPermissionState = { canRead: false, canManage: false };
let paymentsEnabled = false;
let activeTenantId: string | null = "tenant-a";

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
      i18n: { changeLanguage: vi.fn() },
    }),
  };
});

vi.mock("@/shared/theme/themeStore", () => ({
  useThemeStore: () => ({ theme: "light", setTheme: vi.fn() }),
}));

vi.mock("@/lib/auth-provider", () => ({
  useAuth: () => ({
    user: { name: "Test User", email: "test@example.com", activeTenantId },
    logout: vi.fn(),
  }),
}));

vi.mock("@/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspace: { name: "Acme" }, activeWorkspaceId: "workspace-a" }),
}));

vi.mock("@/shared/workspaces/workspace-config-provider", () => ({
  useWorkspaceConfig: () => ({
    isLoading: false,
    error: null,
    navigationGroups: navigationGroupsState,
  }),
}));

vi.mock("@/modules/tax/hooks/useTaxCapabilitiesQuery", () => ({
  useTaxCapabilitiesQuery: () => ({ data: { paymentsEnabled } }),
}));

vi.mock("@/shared/workspaces/WorkspaceSwitcher", () => ({
  WorkspaceSwitcher: () => <div data-testid="workspace-switcher" />,
}));

vi.mock("@/shared/components/Logo", () => ({
  Logo: () => <div data-testid="logo" />,
}));

vi.mock("@/modules/notifications/components/notification-bell", () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}));

vi.mock("@/shared/utils/iconMapping", () => ({
  getIconByName: () => () => <span data-testid="icon" />,
}));

vi.mock("@/shared/lib/permissions", () => ({
  useCanReadTenants: () => ({
    can: tenantPermissionState.canRead,
    isLoading: false,
    error: null,
  }),
  useCanManageTenants: () => ({
    can: tenantPermissionState.canManage,
    isLoading: false,
    error: null,
  }),
}));

vi.mock("@corely/web-features/modules/invoices", () => ({
  InvoiceTimeShortcut: () => <a href="/invoices/time">Invoice timer</a>,
}));

vi.mock("@corely/web-shared/shared/surface", () => ({
  useSurfaceId: () => surfaceIdState,
}));

const render = (ui: React.ReactElement) =>
  testingRender(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>
  );

describe("AppSidebar", () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;

  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  afterAll(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
    vi.unstubAllGlobals();
  });

  afterEach(cleanup);

  beforeEach(() => {
    surfaceIdState = "platform";
    tenantPermissionState = { canRead: false, canManage: false };
    paymentsEnabled = false;
    activeTenantId = "tenant-a";
    navigationGroupsState = [
      {
        id: "tax",
        defaultLabel: "Tax",
        items: [
          {
            id: "tax-filings",
            label: "Filings",
            route: "/tax/filings",
            icon: "Files",
          },
          {
            id: "tax-payments",
            label: "Payments",
            route: "/tax/payments",
            icon: "CreditCard",
          },
        ],
      },
    ];
  });

  it.each([false, true])(
    "uses the same Tax payments visibility in the sidebar and palette (%s)",
    async (enabled) => {
      paymentsEnabled = enabled;
      render(
        <MemoryRouter initialEntries={["/tax"]}>
          <AppShell />
        </MemoryRouter>
      );

      expect(screen.queryAllByTestId("nav-tax-payments")).toHaveLength(enabled ? 2 : 0);
      expect(screen.getAllByTestId("nav-tax-filings")).toHaveLength(2);
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      const palette = await screen.findByRole("dialog");
      expect(palette).toHaveTextContent("Filings");
      if (enabled) {
        expect(palette).toHaveTextContent("Payments");
      } else {
        expect(palette).not.toHaveTextContent("Payments");
      }
    }
  );

  it("keeps import shipments menu active on shipment detail deep links", () => {
    navigationGroupsState = [
      {
        id: "import",
        defaultLabel: "Import",
        items: [
          {
            id: "import-shipments",
            label: "Shipments",
            route: "/import/shipments",
            icon: "Package",
          },
        ],
      },
    ];

    render(
      <MemoryRouter initialEntries={["/import/shipments/shp_123"]}>
        <AppSidebar />
      </MemoryRouter>
    );

    expect(screen.getByTestId("nav-import-shipments")).toHaveClass("bg-sidebar-accent");
  });

  it.each([
    ["/invoices/time?workspaceId=workspace-a", "invoice-time", false],
    ["/invoices/inv_123", "invoices", false],
    ["/invoices/time", "invoices", true],
  ])("highlights one visible invoice link at %s", (path, activeId, hideTime) => {
    navigationGroupsState = [
      {
        id: "invoices",
        defaultLabel: "Invoices",
        items: [
          { id: "invoices", label: "Invoices", route: "/invoices", icon: "FileText" },
          { id: "invoice-time", label: "Time", route: "/invoices/time", icon: "Clock" },
        ],
      },
    ];

    render(
      <MemoryRouter initialEntries={[path]}>
        <AppSidebar hiddenItemIds={hideTime ? ["invoice-time"] : undefined} />
      </MemoryRouter>
    );

    const active = screen.getByTestId(`nav-${activeId}`);
    const sidebar = screen.getByTestId("sidebar-nav");
    expect(Array.from(sidebar.querySelectorAll("a[aria-current]"))).toEqual([active]);
    expect(Array.from(sidebar.querySelectorAll("a.bg-sidebar-accent"))).toEqual([active]);
  });

  it.each([
    ["desktop", "/settings#my-account", "settings.navigation.myAccount", false],
    ["mobile", "/settings/workspace", "settings.navigation.workspace", false],
    ["desktop", "/settings", "Settings", false],
    ["desktop", "/settings#my-account", "Settings", true],
    ["desktop", "/settings/workspace", "Settings", true],
  ] as const)("highlights one %s settings link at %s", (variant, path, activeName, collapsed) => {
    navigationGroupsState = [
      {
        id: "settings",
        defaultLabel: "Platform",
        items: [{ id: "settings", label: "Settings", route: "/settings", icon: "Settings" }],
      },
    ];

    render(
      <MemoryRouter initialEntries={[path]}>
        <AppSidebar showSettingsNavigation variant={variant} collapsed={collapsed} />
      </MemoryRouter>
    );

    const sidebar = screen.getByTestId(variant === "mobile" ? "sidebar-nav-mobile" : "sidebar-nav");
    const active = within(sidebar).getByRole("link", { name: activeName });
    expect(Array.from(sidebar.querySelectorAll("a[aria-current]"))).toEqual([active]);
    expect(Array.from(sidebar.querySelectorAll("a.bg-sidebar-accent"))).toEqual([active]);
  });

  it.each([false, true])(
    "keeps Platform settings visibility in sync for host scope %s",
    async (hostScope) => {
      activeTenantId = hostScope ? null : "tenant-a";
      navigationGroupsState = [
        {
          id: "platform",
          defaultLabel: "Platform",
          items: [
            {
              id: "platform-settings",
              label: "Platform administration",
              route: "/settings/platform",
              icon: "Settings",
            },
          ],
        },
      ];

      render(
        <MemoryRouter initialEntries={["/settings"]}>
          <AppShell />
        </MemoryRouter>
      );

      expect(screen.queryAllByTestId("nav-platform-settings")).toHaveLength(hostScope ? 2 : 0);
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      const palette = await screen.findByRole("dialog");
      expect(palette).toHaveTextContent("Settings");
      if (hostScope) {
        expect(palette).toHaveTextContent("Platform administration");
      } else {
        expect(palette).not.toHaveTextContent("Platform administration");
      }
    }
  );

  it.each([
    ["platform", "/crm/accounts/account", false],
    ["platform", "/settings/engagement/templates", false],
    ["crm", "/customers/customer", false],
    ["platform", "/invoices", true],
    ["platform", "/dashboard", true],
  ] as const)("scopes the Invoice timer on %s at %s", (surface, path, visible) => {
    surfaceIdState = surface;
    navigationGroupsState = [
      { id: "crm", defaultLabel: "CRM", items: [] },
      {
        id: "invoices",
        defaultLabel: "Invoices",
        items: [{ id: "invoice-time", label: "Time", route: "/invoices/time", icon: "Clock" }],
      },
    ];
    render(
      <MemoryRouter initialEntries={[path]}>
        <AppShell />
      </MemoryRouter>
    );
    expect(screen.queryAllByRole("link", { name: "Invoice timer" })).toHaveLength(visible ? 1 : 0);
  });

  it.each([false, true])("separates labelled menu sections (collapsed: %s)", (collapsed) => {
    const item = (id: string, section: string) => ({
      id,
      section,
      label: id,
      route: `/crm/${id}`,
      icon: "Users",
    });
    navigationGroupsState = [
      {
        id: "crm",
        defaultLabel: "CRM",
        items: [
          item("crm-dashboard", "crm"),
          item("crm-leads", "crm-pipeline"),
          item("crm-deals", "crm-pipeline"),
          item("crm-people", "crm-contacts"),
        ],
      },
    ];

    render(
      <MemoryRouter initialEntries={["/crm"]}>
        <AppSidebar collapsed={collapsed} />
      </MemoryRouter>
    );

    const sidebar = screen.getByTestId("sidebar-nav");
    const headings = Array.from(sidebar.querySelectorAll("[data-testid^='nav-section-']"));
    expect(headings.map((heading) => heading.textContent)).toEqual(
      collapsed ? [] : ["nav.sections.crmPipeline", "nav.sections.crmContacts"]
    );
    expect(within(sidebar).queryAllByRole("separator")).toHaveLength(collapsed ? 2 : 0);
    if (!collapsed) {
      // The heading sits directly above the first item of its section.
      expect(headings[0].nextElementSibling).toBe(screen.getByTestId("nav-crm-leads"));
      expect(headings[1].nextElementSibling).toBe(screen.getByTestId("nav-crm-people"));
    }
  });

  it.each([
    ["/directory/restaurants", 2],
    ["/settings/tenants", 2],
    ["/dashboard", 0],
  ])("shows host administration without other apps' menus on %s", (path, hostLinks) => {
    tenantPermissionState = { canRead: true, canManage: true };
    navigationGroupsState = [
      {
        id: "invoices",
        defaultLabel: "Invoices",
        items: [{ id: "invoices", label: "Invoices", route: "/invoices", icon: "FileText" }],
      },
    ];
    render(
      <MemoryRouter initialEntries={[path]}>
        <AppShell />
      </MemoryRouter>
    );
    expect(screen.queryAllByTestId("nav-directory-restaurants")).toHaveLength(hostLinks);
    expect(screen.queryAllByTestId("nav-platform-tenants")).toHaveLength(hostLinks);
    expect(screen.queryAllByTestId("nav-invoices")).toHaveLength(0);
  });

  it("hides platform admin links outside the platform surface", () => {
    surfaceIdState = "crm";
    tenantPermissionState = { canRead: true, canManage: true };

    render(
      <MemoryRouter>
        <AppSidebar />
      </MemoryRouter>
    );

    expect(screen.queryByTestId("nav-platform-tenants")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nav-directory-restaurants")).not.toBeInTheDocument();
  });
});
