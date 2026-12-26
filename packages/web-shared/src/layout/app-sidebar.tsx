import React from "react";
import type { WorkspaceNavigationGroup, WorkspaceNavigationItem } from "@corely/contracts";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  ChevronLeft,
  Moon,
  Sun,
  Globe,
  LogOut,
  Users,
  Store,
  BookOpen,
} from "lucide-react";
import { LanguageSelector } from "@corely/web-shared/shared/components/LanguageSelector";
import { useThemeStore } from "@corely/web-shared/shared/theme/themeStore";
import { cn } from "@corely/web-shared/shared/lib/utils";
import { WorkspaceSwitcher } from "@corely/web-shared/shared/workspaces/WorkspaceSwitcher";
import {
  Logo,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@corely/ui";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { getIconByName } from "@corely/web-shared/shared/utils/iconMapping";
import { useWorkspaceConfig } from "@corely/web-shared/shared/workspaces/workspace-config-provider";
import {
  resolveNavigationGroupLabelKey,
  resolveNavigationItemLabelKey,
  resolveNavigationSectionLabelKey,
} from "@corely/web-shared/shared/workspaces/navigation-labels";
import { useCanManageTenants, useCanReadTenants } from "@corely/web-shared/shared/lib/permissions";
import { getDocsUrlForPath } from "@corely/web-shared/shared/lib/docs-url";
import { useSurfaceId } from "@corely/web-shared/shared/surface";
import {
  filterSidebarNavigation,
  resolveCurrentSidebarDestination,
  resolveSidebarSectionHeadings,
} from "./sidebar-navigation";

export type WorkspaceSwitcherMode = "always" | "multi" | "hidden";

type SidebarChildLink = {
  route: string;
  label: string;
  exact?: boolean;
};

export interface AppSidebarProps {
  collapsed?: boolean;
  onToggle?: () => void;
  variant?: "desktop" | "mobile";
  navigationGroups?: WorkspaceNavigationGroup[];
  isConfigLoading?: boolean;
  configError?: Error | null;
  hiddenItemIds?: readonly string[];
  showPlatformAdminNav?: boolean;
  workspaceSwitcherMode?: WorkspaceSwitcherMode;
  allowWorkspaceCreation?: boolean;
  notificationBell?: React.ReactNode;
  directoryLink?: React.ReactNode;
  getNavigationChildren?: (item: WorkspaceNavigationItem) => SidebarChildLink[];
  logo?: React.ReactNode;
  onNavigate?: () => void;
}

const isWorkspaceSwitcherVisible = (mode: WorkspaceSwitcherMode, workspaceCount: number) => {
  if (mode === "hidden") {
    return false;
  }

  if (mode === "multi") {
    return workspaceCount > 1;
  }

  return true;
};

function sidebarLinkColor(isCurrent: boolean) {
  return isCurrent
    ? "bg-sidebar-accent text-sidebar-accent-foreground"
    : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground";
}

export function AppSidebar({
  collapsed = false,
  onToggle,
  variant = "desktop",
  navigationGroups,
  isConfigLoading,
  configError,
  hiddenItemIds,
  showPlatformAdminNav = true,
  workspaceSwitcherMode = "always",
  allowWorkspaceCreation,
  notificationBell,
  directoryLink,
  getNavigationChildren,
  logo,
  onNavigate,
}: AppSidebarProps) {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useThemeStore();
  const { user, logout } = useAuth();
  const { activeWorkspace, workspaces } = useWorkspace();
  const surfaceId = useSurfaceId();
  const { can: canReadTenants } = useCanReadTenants();
  const { can: canManageTenants } = useCanManageTenants();
  const {
    isLoading: isWorkspaceConfigLoading,
    error: workspaceConfigError,
    navigationGroups: workspaceNavigationGroups,
  } = useWorkspaceConfig();

  const resolvedLoading = isConfigLoading ?? isWorkspaceConfigLoading;
  const resolvedError = configError ?? workspaceConfigError;
  const workspaceCount = Array.isArray(workspaces) ? workspaces.length : 0;
  const showSwitcher = isWorkspaceSwitcherVisible(workspaceSwitcherMode, workspaceCount);
  const isHostScope = user?.activeTenantId === null;
  const showSurfacePlatformAdminNav =
    showPlatformAdminNav && surfaceId === "platform" && (canReadTenants || canManageTenants);

  const sourceGroups = navigationGroups ?? workspaceNavigationGroups;
  const resolvedGroups = React.useMemo(
    () => filterSidebarNavigation(sourceGroups, isHostScope, hiddenItemIds),
    [sourceGroups, isHostScope, hiddenItemIds]
  );

  const toggleTheme = () => {
    setTheme(theme === "dark" ? "light" : "dark");
  };

  const unknownLabel = t("common.unknown");
  const { pathname, hash } = useLocation();
  const docsUrl = getDocsUrlForPath(pathname, i18n.language);
  const groupsWithChildren = resolvedGroups.map((group) => {
    const sectionHeadings = resolveSidebarSectionHeadings(
      group.items,
      resolveNavigationSectionLabelKey
    );
    return {
      ...group,
      entries: group.items.map((item, index) => ({
        item,
        children: getNavigationChildren?.(item) ?? [],
        sectionLabelKey: sectionHeadings[index],
        startsGroup: index === 0,
      })),
    };
  });
  const platformLinks = [
    {
      id: "platform-tenants",
      route: "/settings/tenants",
      exact: true,
      icon: Users,
      labelKey: "nav.tenants",
      visible: canReadTenants,
    },
    {
      id: "directory-restaurants",
      route: "/directory/restaurants",
      icon: Store,
      labelKey: "nav.directory.restaurants",
      visible: canManageTenants,
    },
  ].filter((link) => showSurfacePlatformAdminNav && link.visible);
  const currentDestination = resolveCurrentSidebarDestination(
    [
      ...groupsWithChildren.flatMap(({ entries }) =>
        entries.flatMap(({ item, children }) => [item, ...children])
      ),
      ...platformLinks,
    ],
    pathname,
    hash
  );

  return (
    <aside
      className={cn(
        "flex h-[100dvh] w-full flex-col overflow-hidden bg-sidebar border-r border-sidebar-border transition-all duration-300",
        collapsed ? "lg:w-16" : "lg:w-64"
      )}
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-sidebar-border px-4 pt-[env(safe-area-inset-top)]">
        {collapsed ? (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggle}
            className="text-muted-foreground hover:text-foreground mx-auto"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        ) : (
          <>
            {logo ?? <Logo size="md" showText={!collapsed} />}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onToggle}
              className="text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
          </>
        )}
      </div>

      <div className="px-3 py-3">
        {showSwitcher ? (
          <WorkspaceSwitcher collapsed={collapsed} allowCreate={allowWorkspaceCreation} />
        ) : null}
      </div>

      <nav
        className="flex-1 overflow-y-auto py-4 px-3 scrollbar-thin"
        data-testid={`sidebar-nav${variant === "mobile" ? "-mobile" : ""}`}
      >
        {directoryLink}
        {resolvedLoading ? (
          <div className="space-y-2 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-sidebar-accent/30 rounded-lg" />
            ))}
          </div>
        ) : resolvedError ? (
          <div className="px-3 py-4 text-sm text-muted-foreground">
            {t("errors.loadMenuFailed")}
          </div>
        ) : resolvedGroups.length > 0 || showSurfacePlatformAdminNav ? (
          <>
            {groupsWithChildren.map((group) => {
              return (
                <div key={group.id} className="space-y-1">
                  {!collapsed && (
                    <div className="px-3 pt-4 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {(() => {
                        const key = resolveNavigationGroupLabelKey(group);
                        return key
                          ? t(key, { defaultValue: group.defaultLabel })
                          : group.defaultLabel;
                      })()}
                    </div>
                  )}
                  {group.entries.map(({ item, children, sectionLabelKey, startsGroup }) => {
                    const Icon = getIconByName(item.icon);
                    const openInNewTab =
                      item.id === "booking-public-page" || item.route === "/booking/public-page";
                    const itemLabelKey = resolveNavigationItemLabelKey(item);
                    const itemLabel = itemLabelKey
                      ? t(itemLabelKey, { defaultValue: item.label })
                      : item.label;
                    const isCurrent =
                      item === currentDestination ||
                      (collapsed && children.some((child) => child === currentDestination));
                    return (
                      <React.Fragment key={item.id}>
                        {sectionLabelKey && !collapsed && (
                          <div
                            data-testid={`nav-section-${item.section}`}
                            className="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground"
                          >
                            {t(sectionLabelKey)}
                          </div>
                        )}
                        {sectionLabelKey && collapsed && !startsGroup && (
                          <div
                            role="separator"
                            className="mx-2 my-2 border-t border-sidebar-border"
                          />
                        )}
                        <Link
                          to={item.route || "#"}
                          target={openInNewTab ? "_blank" : undefined}
                          rel={openInNewTab ? "noreferrer" : undefined}
                          data-testid={`nav-${item.id}`}
                          aria-label={collapsed ? itemLabel : undefined}
                          aria-current={isCurrent ? "page" : undefined}
                          title={collapsed ? itemLabel : undefined}
                          onClick={onNavigate}
                          className={cn(
                            "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
                            sidebarLinkColor(isCurrent)
                          )}
                        >
                          <Icon className="h-5 w-5 shrink-0" />
                          {!collapsed && <span>{itemLabel}</span>}
                          {!collapsed && item.pinned && (
                            <span className="ml-auto text-xs text-muted-foreground">📌</span>
                          )}
                        </Link>
                        {!collapsed && children.length > 0 && (
                          <ul
                            aria-label={itemLabel}
                            className="ms-5 space-y-1 border-s border-sidebar-border ps-2"
                          >
                            {children.map((child) => (
                              <li key={child.route}>
                                <Link
                                  to={child.route}
                                  onClick={onNavigate}
                                  aria-current={
                                    child === currentDestination ? "location" : undefined
                                  }
                                  className={cn(
                                    "flex min-h-10 items-center rounded-lg px-3 py-2 text-sm",
                                    sidebarLinkColor(child === currentDestination),
                                    child === currentDestination && "font-medium"
                                  )}
                                >
                                  {child.label}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              );
            })}

            {showSurfacePlatformAdminNav && (
              <div className="space-y-1">
                {!collapsed && (
                  <div className="px-3 pt-4 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("nav.groups.platform")}
                  </div>
                )}
                {platformLinks.map((link) => {
                  const Icon = link.icon;
                  const label = t(link.labelKey);
                  const isCurrent = link === currentDestination;
                  return (
                    <Link
                      key={link.id}
                      to={link.route}
                      data-testid={`nav-${link.id}`}
                      aria-current={isCurrent ? "page" : undefined}
                      aria-label={collapsed ? label : undefined}
                      onClick={onNavigate}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
                        sidebarLinkColor(isCurrent)
                      )}
                    >
                      <Icon className="h-5 w-5 shrink-0" />
                      {!collapsed && <span>{label}</span>}
                    </Link>
                  );
                })}
              </div>
            )}
          </>
        ) : null}
      </nav>

      <div className="shrink-0 space-y-2 border-t border-sidebar-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className={cn("flex items-center", collapsed ? "flex-col gap-2" : "gap-2 px-2")}>
          {notificationBell ?? null}

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleTheme}
            className="text-muted-foreground hover:text-foreground"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          <LanguageSelector />

          {!collapsed ? (
            <Button variant="ghost" size="icon-sm" asChild>
              <a href={docsUrl} target="_blank" rel="noreferrer" aria-label={t("common.docs")}>
                <Globe className="h-4 w-4" />
              </a>
            </Button>
          ) : null}
        </div>

        {!collapsed && user && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                data-testid="user-menu-trigger"
                className="flex items-center gap-3 w-full px-3 py-2 rounded-lg hover:bg-sidebar-accent/50 transition-colors"
              >
                {(() => {
                  const userName = (user?.name ?? "").trim();
                  const userInitials = userName
                    ? userName
                        .split(/\s+/)
                        .map((n) => n[0])
                        .join("")
                    : "?";

                  return (
                    <div className="h-8 w-8 rounded-full bg-accent flex items-center justify-center text-accent-foreground text-sm font-medium">
                      {userInitials || unknownLabel}
                    </div>
                  );
                })()}
                <div className="min-w-0 flex-1 text-left">
                  <div className="text-sm font-medium text-sidebar-foreground truncate">
                    {user?.name ?? unknownLabel}
                  </div>
                  <div className="text-xs text-muted-foreground truncate">
                    {activeWorkspace?.name || ""}
                  </div>
                </div>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56" data-testid="user-menu">
              <div className="px-2 py-1.5">
                <div className="text-sm font-medium">{user?.name ?? unknownLabel}</div>
                <div className="text-xs text-muted-foreground">{user.email}</div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href={docsUrl} target="_blank" rel="noreferrer">
                  <BookOpen className="h-4 w-4 mr-2" />
                  {t("common.docs")}
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="logout"
                className="text-danger"
                onSelect={(event) => {
                  event.preventDefault();
                  void logout();
                }}
              >
                <LogOut className="h-4 w-4 mr-2" />
                {t("common.logout")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </aside>
  );
}
