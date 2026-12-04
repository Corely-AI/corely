import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, LoadingSkeleton } from "@corely/ui";
import {
  CrmImportMappingSchema,
  type CrmImportMapping,
  type CrmImportJob,
} from "@corely/contracts";
import { crmImportsApi } from "@corely/web-shared/lib/crm-imports-api";
import { useCrmImports } from "../hooks/use-crm-imports";
import { ImportError, ImportSelect, useImportRequestKey } from "./crm-import-ui";

const emptyMapping: CrmImportMapping = {
  fields: {},
  customFields: {},
  match: "NONE",
  duplicates: "CREATE",
  decimalFormat: "DOT",
  dateFormat: "ISO",
};
export function CrmImportMappingForm({
  job,
  onSaved,
  onCancel,
}: {
  job: CrmImportJob;
  onSaved: (job: CrmImportJob) => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const { key } = useCrmImports();
  const keys = useImportRequestKey();
  const [mapping, setMapping] = useState<CrmImportMapping>(job.mapping ?? emptyMapping);
  const metadata = useQuery({
    queryKey: key("metadata", job.destination),
    queryFn: () => crmImportsApi.metadata(job.destination),
    meta: { persist: false },
  });
  const mutation = useMutation({
    mutationFn: () =>
      crmImportsApi.preview(job.id, {
        mapping: CrmImportMappingSchema.parse(mapping),
        idempotencyKey: keys.get(JSON.stringify(mapping)),
      }),
    onSuccess: (next) => {
      keys.clear();
      onSaved(next);
    },
  });
  if (metadata.isPending) {
    return <LoadingSkeleton variant="form" label={t("common.loading")} />;
  }
  if (metadata.isError) {
    return <ImportError error={metadata.error} retry={() => void metadata.refetch()} />;
  }
  const options = [
    { value: "NONE", label: t("crm.imports.ignore") },
    ...metadata.data.fields.map((field) => ({
      value: "field:" + field,
      label: t("crm.imports.fields." + field),
    })),
    ...metadata.data.customFields.map((field) => ({
      value: "custom:" + field.id,
      label: t("crm.imports.customField", { label: field.label }),
    })),
  ];
  function target(index: number) {
    const field = Object.entries(mapping.fields).find(([, column]) => column === index)?.[0];
    const custom = Object.entries(mapping.customFields).find(([, column]) => column === index)?.[0];
    return field ? "field:" + field : custom ? "custom:" + custom : "NONE";
  }
  function mapColumn(index: number, value: string) {
    const fields = { ...mapping.fields },
      customFields = { ...mapping.customFields };
    for (const field of Object.keys(fields) as (keyof typeof fields)[]) {
      if (fields[field] === index) {
        delete fields[field];
      }
    }
    for (const field of Object.keys(customFields)) {
      if (customFields[field] === index) {
        delete customFields[field];
      }
    }
    if (value.startsWith("field:")) {
      const field = metadata.data?.fields.find((field) => "field:" + field === value);
      if (field) {
        fields[field] = index;
      }
    }
    if (value.startsWith("custom:")) {
      customFields[value.slice(7)] = index;
    }
    setMapping({ ...mapping, fields, customFields });
  }
  const matches =
    job.destination === "DEALS"
      ? ["NONE", "ID"]
      : job.destination === "COMPANIES"
        ? ["NONE", "ID", "EMAIL", "PHONE", "DOMAIN"]
        : ["NONE", "ID", "EMAIL", "PHONE"];
  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate();
  }
  return (
    <form
      onSubmit={submit}
      className="space-y-5 rounded-lg border border-border bg-card p-4 sm:p-6"
    >
      <div>
        <h2 className="text-h2">{t("crm.imports.mapping")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("crm.imports.mappingHelp")}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {job.headers.map((header, index) => (
          <div key={index} className="min-w-0 rounded-lg border border-border p-3 space-y-2">
            <ImportSelect
              id={"import-column-" + index}
              label={header}
              value={target(index)}
              options={options.filter(
                (option) =>
                  option.value === "NONE" ||
                  option.value === target(index) ||
                  !job.headers.some((_, other) => other !== index && target(other) === option.value)
              )}
              onChange={(value) => mapColumn(index, value)}
              disabled={mutation.isPending}
            />
            <p className="text-xs text-muted-foreground break-words">
              {t("crm.imports.sample")}:{" "}
              {job.sample
                .slice(0, 3)
                .map((row) => row[index] || "—")
                .join(" · ")}
            </p>
          </div>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{t("crm.imports.relationshipHelp")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <ImportSelect
          id="import-match"
          label={t("crm.imports.match")}
          value={mapping.match}
          options={matches.map((value) => ({ value, label: t("crm.imports.matches." + value) }))}
          onChange={(value) =>
            setMapping({ ...mapping, match: value as CrmImportMapping["match"] })
          }
          disabled={mutation.isPending}
        />
        <ImportSelect
          id="import-duplicates"
          label={t("crm.imports.duplicates")}
          value={mapping.duplicates}
          options={["CREATE", "SKIP", "UPDATE"].map((value) => ({
            value,
            label: t("crm.imports.duplicateOptions." + value),
          }))}
          onChange={(value) =>
            setMapping({ ...mapping, duplicates: value as CrmImportMapping["duplicates"] })
          }
          disabled={mutation.isPending}
        />
        <ImportSelect
          id="import-decimal"
          label={t("crm.imports.decimal")}
          value={mapping.decimalFormat}
          options={["DOT", "COMMA"].map((value) => ({
            value,
            label: t("crm.imports.decimals." + value),
          }))}
          onChange={(value) =>
            setMapping({ ...mapping, decimalFormat: value as CrmImportMapping["decimalFormat"] })
          }
          disabled={mutation.isPending}
        />
        <ImportSelect
          id="import-date"
          label={t("crm.imports.date")}
          value={mapping.dateFormat}
          options={["ISO", "DMY", "MDY"].map((value) => ({
            value,
            label: t("crm.imports.dates." + value),
          }))}
          onChange={(value) =>
            setMapping({ ...mapping, dateFormat: value as CrmImportMapping["dateFormat"] })
          }
          disabled={mutation.isPending}
        />
      </div>
      <p className="text-sm text-muted-foreground">{t("crm.imports.duplicateHelp")}</p>
      {mutation.isError && <ImportError error={mutation.error} />}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="accent"
          type="submit"
          disabled={mutation.isPending || !Object.keys(mapping.fields).length}
        >
          {t(mutation.isPending ? "common.loading" : "crm.imports.preview")}
        </Button>
        {onCancel && (
          <Button variant="outline" type="button" onClick={onCancel} disabled={mutation.isPending}>
            {t("common.cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}
