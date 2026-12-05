import type { InvoiceDto, VietnameseVatClassification } from "@corely/contracts";
import {
  VIETNAMESE_VAT_PILOT_END_EXCLUSIVE,
  VIETNAMESE_VAT_PILOT_START,
  VietnameseVatSnapshotSchema,
} from "@corely/contracts";
import { useQuery } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import { format, isValid } from "date-fns";
import { Controller, useFormContext } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useInvoiceKeys, useInvoicesApi, useInvoiceWorkspace } from "../../invoice-runtime";
import type { InvoiceFormData } from "../../schemas/invoice-form.schema";

const unclassified = "unclassified:";

export function useVietnameseVatClassifications(enabled: boolean, readOnlyInvoice?: InvoiceDto) {
  const { watch } = useFormContext<InvoiceFormData>();
  const date = watch("invoiceDate");
  const taxDate = date && isValid(date) ? format(date, "yyyy-MM-dd") : "";
  const isPilotDate =
    taxDate >= VIETNAMESE_VAT_PILOT_START && taxDate < VIETNAMESE_VAT_PILOT_END_EXCLUSIVE;
  const api = useInvoicesApi();
  const keys = useInvoiceKeys("invoice-vietnamese-vat-profile");
  const { activeWorkspace } = useInvoiceWorkspace();
  const query = useQuery({
    queryKey: keys.detail(taxDate),
    queryFn: ({ signal }) => api.getVietnameseVatProfile(taxDate, signal),
    enabled: enabled && isPilotDate && !!activeWorkspace?.id && !readOnlyInvoice,
    retry: false,
  });
  if (readOnlyInvoice) {
    const snapshot = VietnameseVatSnapshotSchema.safeParse(readOnlyInvoice.taxSnapshot?.vietnamVat);
    return { classifications: snapshot.data?.classifications ?? [], status: undefined };
  }
  if (!isPilotDate) {
    return { classifications: [], status: "outsidePilot" as const };
  }
  if (query.isError) {
    return { classifications: [], status: "unavailable" as const };
  }
  if (query.isFetching && !query.data) {
    return { classifications: [], status: "loading" as const };
  }
  return {
    classifications: query.data?.classifications ?? [],
    status: query.data ? undefined : ("noProfile" as const),
  };
}

export function VietnameseVatClassificationField({
  index,
  classifications,
  readOnly,
}: {
  index: number;
  classifications: VietnameseVatClassification[];
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const { control } = useFormContext<InvoiceFormData>();
  const label = `${t("invoices.vietnameseVat.classification")} ${index + 1}`;

  function optionLabel(classification: VietnameseVatClassification) {
    return `${classification.label} · ${t(`invoices.vietnameseVat.${classification.treatment}`)}`;
  }

  return (
    <Controller
      control={control}
      name={`lineItems.${index}.vietnamVatClassificationId`}
      render={({ field }) => {
        const selected = classifications.find(({ id }) => id === field.value);
        if (readOnly) {
          return field.value ? (
            <p className="text-xs text-muted-foreground">
              {t("invoices.vietnameseVat.classification")} ·{" "}
              {selected ? optionLabel(selected) : field.value}
            </p>
          ) : (
            <></>
          );
        }
        return (
          <div className="max-w-60 space-y-1 text-xs text-muted-foreground">
            <label htmlFor={`invoice-vat-classification-${index}`}>
              {t("invoices.vietnameseVat.classification")}
            </label>
            <Select
              value={field.value ?? unclassified}
              onValueChange={(value) => field.onChange(value === unclassified ? null : value)}
              disabled={classifications.length === 0}
            >
              <SelectTrigger
                id={`invoice-vat-classification-${index}`}
                aria-label={label}
                ref={field.ref}
                onBlur={field.onBlur}
                className="h-auto min-h-9 min-w-36 gap-2 text-left [&>span]:line-clamp-none [&>span]:whitespace-normal"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={unclassified}>{t("invoices.vietnameseVat.choose")}</SelectItem>
                {field.value && !selected && (
                  <SelectItem value={field.value}>{field.value}</SelectItem>
                )}
                {classifications.map((classification) => (
                  <SelectItem key={classification.id} value={classification.id}>
                    {optionLabel(classification)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      }}
    />
  );
}
