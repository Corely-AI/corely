import React from "react";
import { useTranslation } from "react-i18next";
import { useFormContext, useFieldArray, Controller } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Input } from "@corely/ui";
import { Button } from "@corely/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import { type InvoiceFormData } from "../../schemas/invoice-form.schema";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { MoneyAmountInput } from "@corely/web-shared/shared/components/money-amount-input";
import {
  currencyMinorUnitDigits,
  invoiceDocumentLineNetCents,
  invoiceLineNetCents,
  type InvoiceDto,
} from "@corely/contracts";
import {
  useVietnameseVatClassifications,
  VietnameseVatClassificationField,
} from "./vietnamese-vat-classification";

const UNITS = ["h", "day", "piece", "service"];

interface InvoiceLineItemsProps {
  locale: string;
  sourceInvoice?: InvoiceDto;
  readOnlyInvoice?: InvoiceDto;
}

export function InvoiceLineItems({
  locale,
  sourceInvoice,
  readOnlyInvoice,
}: InvoiceLineItemsProps) {
  const { t } = useTranslation();
  const {
    register,
    control,
    formState: { errors },
    watch,
  } = useFormContext<InvoiceFormData>();
  const currency = sourceInvoice?.currency ?? (watch("currency") || "EUR");
  const digits = currencyMinorUnitDigits(currency);
  const isVietnamese = currency === "VND";
  const vat = useVietnameseVatClassifications(isVietnamese, readOnlyInvoice ?? sourceInvoice);

  const { fields, append, remove } = useFieldArray({
    control,
    name: "lineItems",
  });

  return (
    <div className="space-y-4">
      {isVietnamese && vat.status && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(`invoices.vietnameseVat.${vat.status}`)}
        </p>
      )}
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
                  : Number.isSafeInteger(unitPriceCents)
                    ? invoiceLineNetCents(qty, unitPriceCents)
                    : Number.NaN;
              const lineItemError = errors.lineItems?.[index]?.description;
              const rateError = errors.lineItems?.[index]?.unitPriceCents;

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
                      {isVietnamese && (
                        <VietnameseVatClassificationField
                          index={index}
                          classifications={vat.classifications}
                          readOnly={Boolean(readOnlyInvoice || sourceInvoice)}
                        />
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
                        render={({ field: { value, onChange, onBlur, name, ref } }) => (
                          <MoneyAmountInput
                            ref={ref}
                            name={name}
                            aria-label={`${t("invoices.rate")} ${index + 1}`}
                            data-testid={`invoice-line-rate-${index}`}
                            readOnly={Boolean(sourceInvoice)}
                            digits={digits}
                            amount={value}
                            onAmountChange={onChange}
                            onBlur={onBlur}
                            className={
                              digits === 0
                                ? "border-0 font-mono tabular-nums focus-visible:ring-0 px-0"
                                : "border-0 focus-visible:ring-0 px-0"
                            }
                            style={digits === 0 ? { minWidth: "17ch" } : undefined}
                            aria-invalid={Boolean(rateError)}
                            aria-describedby={
                              rateError ? `invoice-line-rate-error-${index}` : undefined
                            }
                          />
                        )}
                      />
                      <span className="ml-2 text-sm text-muted-foreground">{currency}</span>
                    </div>
                    {rateError && (
                      <p
                        id={`invoice-line-rate-error-${index}`}
                        role="alert"
                        className="mt-1 text-xs text-destructive"
                      >
                        {t(
                          currency === "VND"
                            ? "invoices.invalidWholeDongRate"
                            : "invoices.errors.invalidAmount"
                        )}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-medium">
                    {formatMinorUnitMoney(total, locale, currency)}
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
