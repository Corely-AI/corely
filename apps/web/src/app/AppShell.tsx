import React from "react";
import { matchPath, useLocation } from "react-router-dom";
import { AppShell as SharedAppShell } from "@corely/web-shared";
import { useSurfaceId } from "@corely/web-shared/shared/surface";
import { useTaxCapabilitiesQuery } from "@/modules/tax/hooks/useTaxCapabilitiesQuery";
import { useWorkspaceConfig } from "@/shared/workspaces/workspace-config-provider";
import { TenantAdminSessionBanner } from "../modules/platform/screens/tenant-management/tenant-admin-session-banner";
import { AppSidebar } from "./AppSidebar";
import { isCrmNavigationContext, resolveBackofficeNavigation } from "./backoffice-navigation";
import { InvoiceTimeShortcut } from "@corely/web-features/modules/invoices";

import { useBookingNavigation } from "../modules/openbuk/use-booking-navigation";

const hiddenTaxPaymentItems = ["tax-payments"];

export function AppShell() {
  const { pathname } = useLocation();
  const surfaceId = useSurfaceId();
  const { navigationGroups, isLoading } = useWorkspaceConfig();
  const navigation = React.useMemo(
    () => resolveBackofficeNavigation(pathname, navigationGroups, surfaceId),
    [pathname, navigationGroups, surfaceId]
  );
  const groups = useBookingNavigation(
    navigation.scope === "app" ? navigation.groups : [],
    surfaceId === "platform" && !!matchPath("/openbuk/app/*", pathname)
  );
  const hasTaxPayments = navigation.groups.some((group) =>
    group.items.some((item) => item.id === "tax-payments")
  );
  const { data: taxCapabilities } = useTaxCapabilitiesQuery(!isLoading && hasTaxPayments);
  const showTimer =
    !isCrmNavigationContext(pathname, surfaceId) &&
    pathname !== "/invoices/time" &&
    navigationGroups.some((group) => group.items.some((item) => item.id === "invoice-time"));
  return (
    <SharedAppShell
      navigationGroups={navigation.scope === "app" ? groups : navigation.groups}
      includeWorkspaceQuickActions={navigation.scope === "workspace"}
      sidebarProps={{
        showPlatformAdminNav: navigation.scope === "workspace",
        hiddenItemIds: taxCapabilities?.paymentsEnabled ? undefined : hiddenTaxPaymentItems,
      }}
      topContent={
        <>
          <TenantAdminSessionBanner />
          {showTimer && (
            <div className="flex justify-end px-4 pt-2 sm:px-6">
              <InvoiceTimeShortcut />
            </div>
          )}
        </>
      }
      renderSidebar={(props) => (
        <AppSidebar
          {...props}
          showSettingsNavigation={surfaceId === "platform" && navigation.scope !== "app"}
        />
      )}
    />
  );
}
