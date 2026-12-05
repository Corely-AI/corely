import React, { type FC } from "react";
import { useNavigate } from "react-router-dom";
import { BarChart3, TrendingUp, Scale, PieChart, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@corely/ui";
import { Button } from "@corely/ui";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useSetupStatus } from "../queries";
import { AccountingPrerequisiteError } from "../components/accounting-prerequisite-error";

interface ReportCard {
  id: string;
  title: string;
  description: string;
  icon: typeof BarChart3;
  path: string;
}

/**
 * Reports hub showing all available financial reports
 */
export const ReportsHub: FC = () => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { activeWorkspace } = useWorkspace();
  const setup = useSetupStatus();
  const profile = setup.data?.settings?.reportingProfile;

  const reports: ReportCard[] = [
    {
      id: "trial-balance",
      title: t("accounting.reports.trialBalance.title"),
      description: t("accounting.reports.trialBalance.description"),
      icon: Scale,
      path: "/accounting/reports/trial-balance",
    },
    {
      id: "general-ledger",
      title: t("accounting.reports.generalLedger.title"),
      description: t("accounting.reports.generalLedger.description"),
      icon: BarChart3,
      path: "/accounting/reports/general-ledger",
    },
    {
      id: "profit-loss",
      title: t("accounting.reports.profitLoss.title"),
      description: t("accounting.reports.profitLoss.description"),
      icon: TrendingUp,
      path: "/accounting/reports/profit-loss",
    },
    {
      id: "balance-sheet",
      title: t("accounting.reports.balanceSheet.title"),
      description: t("accounting.reports.balanceSheet.description"),
      icon: PieChart,
      path: "/accounting/reports/balance-sheet",
    },
  ];

  if (profile?.jurisdiction === "VN" && profile.legalEntityId === activeWorkspace?.legalEntityId) {
    reports.push({
      id: "vietnamese-close",
      title: t("accounting.vnClose.title"),
      description: t("accounting.vnClose.description"),
      icon: FileText,
      path: "/accounting/reports/vietnamese-close",
    });
  }

  return (
    <div className="container py-6 space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold">{t("accounting.reports.title")}</h1>
        <p className="text-muted-foreground">{t("accounting.reports.subtitle")}</p>
      </div>

      {setup.error && !setup.data && (
        <AccountingPrerequisiteError
          error={setup.error}
          deniedMessage={t("accounting.operations.accessDenied")}
          retry={() => void setup.refetch()}
        />
      )}

      {/* Report Cards Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {reports.map((report) => {
          const Icon = report.icon;
          return (
            <Card
              key={report.id}
              className="hover:shadow-lg transition-shadow cursor-pointer"
              onClick={() => navigate(report.path)}
            >
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <CardTitle className="flex items-center gap-2">
                      <Icon className="h-5 w-5 text-primary" />
                      {report.title}
                    </CardTitle>
                    <CardDescription>{report.description}</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <Button variant="outline" className="w-full" onClick={() => navigate(report.path)}>
                  {t("accounting.reports.viewReport")}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Info Section */}
      <Card className="bg-muted/50">
        <CardHeader>
          <CardTitle className="text-lg">{t("accounting.reports.aboutTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>{t("accounting.reports.aboutLine1")}</p>
          <p>{t("accounting.reports.aboutLine2")}</p>
          <p className="text-primary font-medium">{t("accounting.reports.aboutLine3")}</p>
        </CardContent>
      </Card>
    </div>
  );
};
