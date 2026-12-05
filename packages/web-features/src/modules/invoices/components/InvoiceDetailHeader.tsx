import React from "react";
import { useTranslation } from "react-i18next";
import { useInvoiceNavigate } from "../invoice-runtime";
import { DetailScreenHeader } from "@corely/web-shared/shared/components/DetailScreenHeader";
import { Button } from "@corely/ui";
import type { InvoiceDto, InvoiceCapabilities } from "@corely/contracts";

interface InvoiceDetailHeaderProps {
  invoice: InvoiceDto;
  capabilities?: InvoiceCapabilities;
  isProcessing: boolean;
  onTransition: (to: string, input?: Record<string, string>) => Promise<void>;
  onAction: (key: string) => Promise<void>;
}

export function InvoiceDetailHeader({
  invoice,
  capabilities,
  isProcessing,
  onTransition,
  onAction,
}: InvoiceDetailHeaderProps) {
  const { t, i18n } = useTranslation();
  const navigate = useInvoiceNavigate();

  const translatedCapabilities = capabilities
    ? {
        ...capabilities,
        status: {
          ...capabilities.status,
          label: t(`invoices.statuses.${capabilities.status.value.toLowerCase()}`, {
            defaultValue: capabilities.status.label,
          }),
        },
        badges: capabilities.badges?.map((badge) => ({
          ...badge,
          label: t(`invoices.badges.${badge.key}`, { defaultValue: badge.label }),
        })),
        transitions: capabilities.transitions?.map((tr) =>
          tr.to === "CANCELED" && invoice.accountingTrace
            ? {
                ...tr,
                label: t("invoices.accounting.correctSale"),
                dangerous: false,
                requiresInput: undefined,
              }
            : { ...tr, label: t(`invoices.transitions.${tr.to}`, { defaultValue: tr.label }) }
        ),
        actions: capabilities.actions?.map((ac) => ({
          ...ac,
          label:
            ac.key === "record_payment"
              ? t(
                  invoice.accountingTrace
                    ? "invoices.accounting.recordReceipt"
                    : "invoices.receivables.recordSettlement"
                )
              : t(`invoices.actions.${ac.key}`, { defaultValue: ac.label }),
        })),
      }
    : null;

  if (!translatedCapabilities) {
    return (
      <div className="flex items-center gap-3">
        <Button
          aria-label={t("common.back")}
          variant="ghost"
          size="icon"
          onClick={() => navigate("/invoices")}
        >
          <span aria-hidden="true" className="text-lg">
            ←
          </span>
        </Button>
        <div>
          <h1 className="text-h1 text-foreground">
            {t("invoices.titleWithNumber", { number: invoice.number ?? t("common.draft") })}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("common.createdAt", {
              date: invoice.createdAt
                ? new Date(invoice.createdAt).toLocaleDateString(i18n.language)
                : t("common.empty"),
            })}
          </p>
        </div>
      </div>
    );
  }

  return (
    <DetailScreenHeader
      title={t("invoices.titleWithNumber", {
        number: invoice.number ?? t("common.draft"),
      })}
      subtitle={t("common.createdAt", {
        date: invoice.createdAt
          ? new Date(invoice.createdAt).toLocaleDateString(i18n.language)
          : t("common.empty"),
      })}
      capabilities={translatedCapabilities}
      onBack={() => navigate("/invoices")}
      onTransition={onTransition}
      onAction={onAction}
      isLoading={isProcessing}
    />
  );
}
