import React from "react";
import { useTranslation } from "react-i18next";
import { useFormContext, Controller } from "react-hook-form";
import { Calendar as CalendarIcon } from "lucide-react";

import { Button } from "@corely/ui";
import { Label } from "@corely/ui";
import { Input } from "@corely/ui";
import { Calendar } from "@corely/ui";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@corely/ui";
import { cn } from "@corely/web-shared/shared/lib/utils";
import { type InvoiceFormData } from "../../schemas/invoice-form.schema";

interface InvoiceMetadataProps {
  onGenerateInvoiceNumber: () => string;
  currencyReadOnly?: boolean;
}

export function InvoiceMetadata({
  onGenerateInvoiceNumber,
  currencyReadOnly = false,
}: InvoiceMetadataProps) {
  const { t, i18n } = useTranslation();
  const {
    register,
    control,
    watch,
    setValue,
    formState: { errors },
  } = useFormContext<InvoiceFormData>();
  const serviceStart = watch("serviceDateStart");
  const serviceEnd = watch("serviceDateEnd");
  const hasPricedLines = watch("lineItems").some(({ unitPriceCents }) => unitPriceCents !== 0);
  const setServicePeriod = (range?: { from?: Date; to?: Date }) => {
    setValue("serviceDateStart", range?.from, { shouldDirty: true });
    setValue("serviceDateEnd", range?.to, { shouldDirty: true });
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="invoice-currency" className="text-xs text-muted-foreground uppercase">
          {t("common.currencyLabel")}
        </Label>
        <Controller
          control={control}
          name="currency"
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={field.onChange}
              disabled={currencyReadOnly || hasPricedLines}
            >
              <SelectTrigger
                id="invoice-currency"
                ref={field.ref}
                aria-describedby={
                  hasPricedLines && !currencyReadOnly ? "invoice-currency-help" : undefined
                }
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set(["EUR", "VND", field.value])].map((currency) => (
                  <SelectItem key={currency} value={currency}>
                    {currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {hasPricedLines && !currencyReadOnly && (
          <p id="invoice-currency-help" className="text-xs text-muted-foreground">
            {t("invoices.clearRatesToChangeCurrency")}
          </p>
        )}
      </div>

      {/* Invoice date */}
      <div className="space-y-2">
        <Label className="text-xs text-muted-foreground uppercase">
          {t("invoices.invoiceDate")}
        </Label>
        <Controller
          control={control}
          name="invoiceDate"
          render={({ field }) => (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !field.value && "text-muted-foreground"
                  )}
                >
                  <span className="sr-only">{t("invoices.invoiceDate")}: </span>
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {field.value ? (
                    field.value.toLocaleDateString(i18n.language)
                  ) : (
                    <span>{t("invoices.selectDate")}</span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={field.value}
                  onSelect={(date) => field.onChange(date || new Date())}
                />
              </PopoverContent>
            </Popover>
          )}
        />
      </div>

      {/* Service date */}
      <div className="space-y-2">
        <Label className="text-xs text-muted-foreground uppercase">
          {t("invoices.serviceDate")}
        </Label>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="w-full justify-start text-left font-normal"
            >
              <span className="sr-only">{t("invoices.serviceDate")}: </span>
              <CalendarIcon className="mr-2 h-4 w-4" />
              {serviceStart ? (
                <>
                  {serviceStart.toLocaleDateString(i18n.language)}
                  {serviceEnd && serviceEnd.getTime() !== serviceStart.getTime()
                    ? ` → ${serviceEnd.toLocaleDateString(i18n.language)}`
                    : null}
                </>
              ) : (
                <span className="text-muted-foreground">{t("invoices.selectDateRange")}</span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="range"
              defaultMonth={serviceStart}
              selected={{ from: serviceStart, to: serviceEnd }}
              onSelect={setServicePeriod}
            />
            {serviceStart && (
              <Button
                type="button"
                variant="ghost"
                className="m-2"
                onClick={() => setServicePeriod()}
              >
                {t("common.reset")}
              </Button>
            )}
          </PopoverContent>
        </Popover>
        {watch("currency") === "VND" && (
          <p className="text-xs text-muted-foreground">{t("invoices.vietnameseVat.serviceDate")}</p>
        )}
      </div>

      {/* Invoice number */}
      <div className="space-y-2">
        <Label className="text-xs text-muted-foreground uppercase">
          {t("invoices.invoiceNumberLabel")}
        </Label>
        <div className="flex gap-2">
          <Input
            {...register("invoiceNumber")}
            aria-label={t("invoices.invoiceNumberLabel")}
            data-testid="invoice-number-input"
            className="min-w-0 font-medium"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => setValue("invoiceNumber", onGenerateInvoiceNumber())}
          >
            {t("invoices.generate")}
          </Button>
        </div>
        {errors.invoiceNumber && (
          <p className="text-sm text-destructive">{errors.invoiceNumber.message}</p>
        )}
      </div>

      {/* Due date */}
      <div className="space-y-2">
        <Label className="text-xs text-muted-foreground uppercase">{t("invoices.dueDate")}</Label>
        <Controller
          control={control}
          name="dueDate"
          render={({ field }) => (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    field.value ? "" : "text-accent"
                  )}
                >
                  <span className="sr-only">{t("invoices.dueDate")}: </span>
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {field.value
                    ? field.value.toLocaleDateString(i18n.language)
                    : t("invoices.selectDate")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={field.value}
                  onSelect={(date) => field.onChange(date)}
                />
              </PopoverContent>
            </Popover>
          )}
        />
      </div>
    </div>
  );
}
