import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, Edit, Mail, Phone, Globe } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { Button } from "@corely/ui";
import { ImportError } from "../components/crm-import-ui";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { CustomAttributesSection } from "@corely/web-shared/shared/custom-attributes";

export default function AccountDetailPage() {
  const { t } = useTranslation();
  const uiCopy = useUiCopy("ui.crm-accountdetailpage");
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: access } = useEffectivePermissions();
  const canManage =
    hasPermission(access?.permissions, "crm.deals.manage") &&
    hasPermission(access?.permissions, "party.customers.manage");

  const {
    data: account,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["account", id],
    queryFn: () => crmApi.getAccount(id!),
    enabled: !!id,
  });
  const { data: customAttributes } = useQuery({
    queryKey: ["account", id, "custom-attributes"],
    queryFn: () => crmApi.getAccountCustomAttributes(id!),
    enabled: !!id,
  });

  if (isLoading) {
    return (
      <div className="p-4 sm:p-6 lg:p-8" data-testid="crm-account-detail-loading">
        <LoadingSkeleton variant="detail" label={t("common.loading")} />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-4 sm:p-6 lg:p-8">
        <ImportError error={error} detail={t("common.error")} retry={() => void refetch()} />
      </div>
    );
  }

  if (!account) {
    return (
      <div className="p-6 lg:p-8">
        <p className="text-muted-foreground">{uiCopy("account-not-found")}</p>
      </div>
    );
  }

  return (
    <div
      className="p-4 sm:p-6 lg:p-8 space-y-6 animate-fade-in motion-reduce:animate-none"
      data-testid="crm-account-detail"
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("common.back")}
          onClick={() => navigate("/crm/accounts")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1 min-w-0">
          <h1 className="text-h1 text-foreground break-words" data-testid="crm-account-detail-name">
            {account.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {uiCopy("account") + " "}
            {t(`crm.accounts.type.${account.accountType.toLowerCase()}`)}
          </p>
        </div>
        {canManage && (
          <Button
            variant="outline"
            className="col-start-2 justify-self-start sm:col-start-3 sm:row-start-1"
            onClick={() => navigate(`/crm/accounts/${id}/edit`)}
            data-testid="crm-account-edit"
          >
            <Edit className="h-4 w-4" />
            {uiCopy("edit")}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Identity Section (Party data) */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4" />
              {uiCopy("contact-information")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {account.email && (
              <div className="flex items-center gap-2 text-sm">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="min-w-0 break-all" data-testid="crm-account-email">
                  {account.email}
                </span>
              </div>
            )}
            {account.phone && (
              <div className="flex items-center gap-2 text-sm">
                <Phone className="h-4 w-4 text-muted-foreground" />
                <span data-testid="crm-account-phone">{account.phone}</span>
              </div>
            )}
            {account.website && (
              <div className="flex items-center gap-2 text-sm">
                <Globe className="h-4 w-4 text-muted-foreground" />
                <a
                  href={account.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 break-all text-primary hover:underline"
                >
                  {account.website}
                </a>
              </div>
            )}
            {!account.email && !account.phone && !account.website && (
              <p className="text-sm text-muted-foreground">{uiCopy("no-contact-information")}</p>
            )}
          </CardContent>
        </Card>

        {/* CRM Profile Section */}
        <Card>
          <CardHeader>
            <CardTitle>{uiCopy("crm-profile")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">{uiCopy("status")}</span>
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                  account.status === "ACTIVE"
                    ? "bg-success/15 text-foreground"
                    : account.status === "PROSPECT"
                      ? "bg-accent/15 text-foreground"
                      : "bg-muted text-muted-foreground"
                }`}
                data-testid="crm-account-status"
              >
                {t(`crm.accounts.status.${account.status.toLowerCase()}`)}
              </span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">{uiCopy("type")}</span>
              <span data-testid="crm-account-type">
                {t(`crm.accounts.type.${account.accountType.toLowerCase()}`)}
              </span>
            </div>
            {account.industry && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{uiCopy("industry")}</span>
                <span className="min-w-0 break-words text-right">{account.industry}</span>
              </div>
            )}
            {account.notes && (
              <div className="mt-4">
                <p className="text-sm text-muted-foreground mb-1">{uiCopy("notes")}</p>
                <p className="text-sm">{account.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div data-testid="crm-account-custom-fields">
        <CustomAttributesSection
          entityType="party"
          mode="read"
          value={
            customAttributes
              ? {
                  customFieldValues: customAttributes.customFieldValues,
                  dimensionAssignments: customAttributes.dimensionAssignments,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
