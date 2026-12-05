import type { ReactNode } from "react";
import { Route } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import {
  AccountingDashboard,
  AccountingPeriodsPage,
  ChartOfAccountsList,
  JournalEntriesList,
  JournalEntryDetailPage,
  NewJournalEntryPage,
  OpeningBalancesPage,
  ReportsHub,
  SetupWizard,
} from "../../modules/accounting/screens";
import { VietnamesePeriodReportPage } from "../../modules/accounting/screens/vietnamese-period-report-page";

function AccountingRouteAccess({
  permission,
  children,
}: {
  permission: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { data, isLoading } = useEffectivePermissions();
  if (isLoading) {
    return <PageLoadingSkeleton />;
  }
  if (!hasPermission(data?.permissions, permission)) {
    return (
      <p role="alert" className="container py-8">
        {t("accounting.operations.accessDenied")}
      </p>
    );
  }
  return <>{children}</>;
}

export const accountingRoutes = (
  <>
    <Route path="/accounting" element={<AccountingDashboard />} />
    <Route path="/accounting/setup" element={<SetupWizard />} />
    <Route path="/accounting/opening-balances" element={<OpeningBalancesPage />} />
    <Route path="/accounting/accounts" element={<ChartOfAccountsList />} />
    <Route
      path="/accounting/journal-entries"
      element={
        <AccountingRouteAccess permission="accounting.ledger.read">
          <JournalEntriesList />
        </AccountingRouteAccess>
      }
    />
    <Route
      path="/accounting/journal-entries/new"
      element={
        <AccountingRouteAccess permission="accounting.ledger.manage">
          <NewJournalEntryPage />
        </AccountingRouteAccess>
      }
    />
    <Route
      path="/accounting/journal-entries/:entryId"
      element={
        <AccountingRouteAccess permission="accounting.ledger.read">
          <JournalEntryDetailPage />
        </AccountingRouteAccess>
      }
    />
    <Route
      path="/accounting/periods"
      element={
        <AccountingRouteAccess permission="accounting.ledger.read">
          <AccountingPeriodsPage />
        </AccountingRouteAccess>
      }
    />
    <Route path="/accounting/reports" element={<ReportsHub />} />
    <Route
      path="/accounting/reports/vietnamese-close"
      element={
        <AccountingRouteAccess permission="accounting.ledger.read">
          <VietnamesePeriodReportPage />
        </AccountingRouteAccess>
      }
    />
  </>
);
