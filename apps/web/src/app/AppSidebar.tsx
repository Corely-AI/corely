import React from "react";
import { Link } from "react-router-dom";
import { LayoutGrid } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NotificationBell } from "@/modules/notifications/components/notification-bell";
import { appCenterLocale, copy } from "../modules/app-center/copy";
import {
  settingsDestinations,
  settingsOverviewPath,
} from "../modules/settings/settings-navigation";
import {
  AppSidebar as SharedAppSidebar,
  type AppSidebarProps as SharedAppSidebarProps,
} from "@corely/web-shared";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export type AppSidebarProps = SharedAppSidebarProps & { showSettingsNavigation?: boolean };

export function AppSidebar({ showSettingsNavigation, ...props }: AppSidebarProps) {
  const { t, i18n } = useTranslation();
  const locale = appCenterLocale(i18n.language ?? "en");
  const { activeWorkspaceId } = useWorkspace();

  return (
    <SharedAppSidebar
      {...props}
      notificationBell={
        activeWorkspaceId && props.variant !== "mobile" ? <NotificationBell /> : undefined
      }
      getNavigationChildren={(item) =>
        showSettingsNavigation && item.route === settingsOverviewPath
          ? settingsDestinations(Boolean(activeWorkspaceId)).map(({ to, label }) => ({
              route: to,
              label: t(label),
              exact: true,
            }))
          : []
      }
      directoryLink={
        <Link
          to="/apps"
          onClick={props.onNavigate}
          title={copy[locale].title}
          className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-sidebar-accent"
        >
          <LayoutGrid size={16} aria-hidden="true" />
          <span className={props.collapsed ? "sr-only" : undefined}>{copy[locale].title}</span>
        </Link>
      }
    />
  );
}
