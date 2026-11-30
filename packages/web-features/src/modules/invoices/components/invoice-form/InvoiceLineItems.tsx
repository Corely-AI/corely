import React from "react";
import { useTranslation } from "react-i18next";
import { useFormContext, useFieldArray, Controller } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Input } from "@corely/ui";
import { Button } from "@corely/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import { type InvoiceFormData } from "../../schemas/invoice-form.schema";
import { formatMoney } from "@corely/web-shared/shared/lib/formatters";
import {
  invoiceDocumentLineNetCents,
  invoiceLineNetCents,
  type InvoiceDto,
} from "@corely/contracts";

const UNITS = ["h", "day", "piece", "service"];

interface InvoiceLineItemsProps {
  locale: string;
  sourceInvoice?: InvoiceDto;
}

const parseRateToCents = (raw: string): number => {
  const normalized = raw.trim().replace(",", ".");
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.round(parsed * 100);
};

export function InvoiceLineItems({ locale, sourceInvoice }: InvoiceLineItemsProps) {
  const { t } = useTranslation();
  const {
    register,
    control,
    formState: { errors },
    watch,
  } = useFormContext<InvoiceFormData>();
  const currency = watch("currency") || t("common.currency");

  const { fields, append, remove } = useFieldArray({
    control,
    name: "lineItems",
  });

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-3">
                {t("invoices.description")}
              </th>
              <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-3 w-32">
                {t("invoices.quantity")}
              </th>
              <th className="text-left text-xs font-medium text-muted-foreground uppercase px-4 py-3 w-32">
                {t("invoices.rate")}
              </th>
              <th className="text-right text-xs font-medium text-muted-foreground uppercase px-4 py-3 w-32">
                {t("invoices.total")}
              </th>
              <th className="w-12"></th>
            </tr>
          </thead>
          <tbody>
            {fields.map((field, index) => {
              const qty = watch(`lineItems.${index}.qty`);
              const unitPriceCents = watch(`lineItems.${index}.unitPriceCents`);
              const sourceLine = sourceInvoice?.lineItems[index];
              const total =
                sourceInvoice && sourceLine
                  ? invoiceDocumentLineNetCents(sourceInvoice, sourceLine)
                  : invoiceLineNetCents(qty, unitPriceCents);
              const lineItemError = errors.lineItems?.[index]?.description;

              return (
                <tr key={field.id} className="border-b border-border">
                  <td className="px-4 py-3">
                    <div className="space-y-1">
                      <Input
                        aria-label={`${t("invoices.description")} ${index + 1}`}
                        data-testid={`invoice-line-description-${index}`}
                        {...register(`lineItems.${index}.description` as const)}
                        readOnly={Boolean(sourceInvoice)}
                        placeholder={t("invoices.description")}
                        className="border-0 focus-visible:ring-0 px-0"
                        aria-invalid={Boolean(lineItemError)}
                      />
                      {lineItemError?.message && (
                        <p className="text-xs text-destructive">{lineItemError.message}</p>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={`${t("invoices.quantity")} ${index + 1}`}
                        data-testid={`invoice-line-qty-${index}`}
                        type="number"
                        {...register(`lineItems.${index}.qty` as const, { valueAsNumber: true })}
                        readOnly={Boolean(sourceInvoice)}
                        className="w-16 border-0 focus-visible:ring-0 px-0"
                        min="0"
                        step="any"
                        aria-invalid={Boolean(errors.lineItems?.[index]?.qty)}
                      />
                      <Controller
                        control={control}
                        name={`lineItems.${index}.unit` as const}
                        render={({ field: { value, onChange } }) => (
                          <Select
                            value={value}
                            onValueChange={onChange}
                            disabled={Boolean(sourceInvoice)}
                          >
                            <SelectTrigger
                              aria-label={`${t("invoices.focused.unit")} ${index + 1}`}
                              className="w-20 h-8 border-0"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {UNITS.map((unit) => (
                                <SelectItem key={unit} value={unit}>
                                  {t(`invoices.units.${unit}`)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>
                    {errors.lineItems?.[index]?.qty && (
                      <p role="alert" className="mt-1 text-xs text-destructive">
                        {t("invoices.positiveQuantityRequired")}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center">
                      <Controller
                        control={control}
                        name={`lineItems.${index}.unitPriceCents` as const}
                        render={({ field: { value, onChange } }) => (
                          <Input
                            aria-label={`${t("invoices.rate")} ${index + 1}`}
                            data-testid={`invoice-line-rate-${index}`}
                            readOnly={Boolean(sourceInvoice)}
                            type="text"
                            inputMode="decimal"
                            value={value / 100}
                            onChange={(e) => {
                              onChange(parseRateToCents(e.target.value));
                            }}
                            className="border-0 focus-visible:ring-0 px-0"
                            placeholder="0.00"
                          />
                        )}
                      />
                      <span className="ml-2 text-sm text-muted-foreground">{currency}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right font-medium">
                    {formatMoney(total, locale, sourceInvoice?.currency)}
                  </td>
                  <td className="px-4 py-3">
                    {!sourceInvoice && fields.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`${t("invoices.focused.removeLine")} ${index + 1}`}
                        onClick={() => remove(index)}
                        className="h-8 w-8"
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!sourceInvoice && (
        <button
          type="button"
          onClick={() => append({ description: "", qty: 1, unit: "h", unitPriceCents: 0 })}
          data-testid="add-invoice-line"
          className="w-full border-2 border-dashed border-accent rounded-lg py-3 px-4 text-accent hover:bg-accent/5 transition-colors flex items-center justify-center gap-2"
        >
          <Plus className="h-4 w-4" />
          {t("invoices.addLine")}
        </button>
      )}
    </div>
  );
}
