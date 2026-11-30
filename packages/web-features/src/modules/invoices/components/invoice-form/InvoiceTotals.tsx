import React from "react";
import { useTranslation } from "react-i18next";
import { useFormContext, Controller } from "react-hook-form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import { type InvoiceFormData } from "../../schemas/invoice-form.schema";
import { formatMoney } from "@corely/web-shared/shared/lib/formatters";
import { invoiceLineNetCents, type InvoiceDto } from "@corely/contracts";

const AVAILABLE_VAT_RATES = [0, 7, 19];

interface InvoiceTotalsProps {
  locale: string;
  sourceInvoice?: InvoiceDto;
}

export function InvoiceTotals({ locale, sourceInvoice }: InvoiceTotalsProps) {
  const { t } = useTranslation();
  const { watch, control } = useFormContext<InvoiceFormData>();

  const lineItems = watch("lineItems") || [];
  const vatRate = watch("vatRate") || 0;

  if (sourceInvoice?.sourceType === "appointment") {
    const { currency, issuedAt, totals } = sourceInvoice;
    return (
      <dl className="space-y-3 border-t border-border pt-6 text-sm">
        <div className="flex justify-between gap-4">
          <dt>{t("invoices.totalAmountNet")}</dt>
          <dd className="font-semibold">{formatMoney(totals.subtotalCents, locale, currency)}</dd>
        </div>
        {issuedAt ? (
          <>
            <div className="flex justify-between gap-4">
              <dt>{t("invoices.vatAmount")}</dt>
              <dd>{formatMoney(totals.taxCents, locale, currency)}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-border pt-3 font-semibold">
              <dt>{t("invoices.totalAmountGross")}</dt>
              <dd>{formatMoney(totals.totalCents, locale, currency)}</dd>
            </div>
          </>
        ) : (
          <div className="text-muted-foreground">{t("invoiceAppointment.taxAtIssue")}</div>
        )}
      </dl>
    );
  }

  const subtotalCents =
    sourceInvoice?.totals.subtotalCents ??
    lineItems.reduce((sum, item) => sum + invoiceLineNetCents(item.qty, item.unitPriceCents), 0);
  const vatCents = sourceInvoice?.issuedAt
    ? sourceInvoice.totals.taxCents
    : Math.round(subtotalCents * (vatRate / 100));
  const totalCents = subtotalCents + vatCents;

  return (
    <div className="space-y-3 pt-6 border-t border-border">
      <div className="flex justify-between items-center pb-3">
        <span className="text-sm font-medium">{t("invoices.totalAmountNet")}</span>
        <span className="text-lg font-semibold">{formatMoney(subtotalCents, locale)}</span>
      </div>

      <div className="flex justify-between items-center pb-3">
        <div className="flex items-center gap-2">
          <span className="text-sm">{t("invoices.vatAmount")}</span>
          <Controller
            control={control}
            name="vatRate"
            render={({ field: { value, onChange } }) => (
              <Select value={String(value)} onValueChange={(val) => onChange(parseInt(val))}>
                <SelectTrigger aria-label={t("invoices.vatAmount")} className="w-24 h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AVAILABLE_VAT_RATES.map((rate) => (
                    <SelectItem key={rate} value={String(rate)}>
                      {rate}%
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <span className="text-lg font-semibold">{formatMoney(vatCents, locale)}</span>
      </div>

      <div className="flex justify-between items-center pt-3 border-t border-border">
        <span className="text-base font-semibold">{t("invoices.totalAmountGross")}</span>
        <span className="text-xl font-bold">{formatMoney(totalCents, locale)}</span>
      </div>
    </div>
  );
}
