import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import { Input, Label } from "@corely/ui";
import type { ShareCrmMailMessage } from "@corely/contracts";
import { crmSearchApi } from "@corely/web-shared/lib/crm-search-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { ImportSelect, ImportError } from "./crm-import-ui";
type Target = ShareCrmMailMessage["target"];
export function CrmRecordPicker({
  value,
  onChange,
  onClear,
  disabled = false,
  peopleOnly = false,
}: {
  value?: Target;
  onChange: (value: Target) => void;
  onClear?: () => void;
  disabled?: boolean;
  peopleOnly?: boolean;
}) {
  const { t } = useTranslation(),
    { key } = useCrmSearchScope(),
    id = useId();
  const [query, setQuery] = useState(""),
    [title, setTitle] = useState("");
  const results = useQuery({
    queryKey: key("record-picker", query, peopleOnly),
    queryFn: ({ signal }) =>
      crmSearchApi.search(
        { q: query.trim(), limit: 20, ...(peopleOnly ? { type: "PEOPLE" } : {}) },
        signal
      ),
    enabled: query.trim().length >= 2 && !disabled,
    meta: { persist: false },
  });
  const selectedRecord = useQuery({
    queryKey: key("record-picker-selected", value?.type, value?.id),
    enabled: !!value,
    meta: { persist: false },
    queryFn: async ({ signal }) => {
      if (!value) {
        return null;
      }
      if (value.type === "lead") {
        return crmSearchApi.resolve({ type: "LEADS", id: value.id }, signal);
      }
      if (value.type === "deal") {
        return crmSearchApi.resolve({ type: "DEALS", id: value.id }, signal);
      }
      try {
        return await crmSearchApi.resolve({ type: "PEOPLE", id: value.id }, signal);
      } catch (error) {
        if (normalizeError(error).status !== 404) {
          throw error;
        }
      }
      return crmSearchApi.resolve({ type: "COMPANIES", id: value.id }, signal);
    },
  });
  const targets =
    results.data?.items.flatMap<{ target: Target; title: string }>((hit) => {
      const target = hit.target;
      if (peopleOnly && target.type !== "PEOPLE") {
        return [];
      }
      if (target.type === "PEOPLE" || target.type === "COMPANIES") {
        return [{ target: { type: "party" as const, id: target.id }, title: hit.title }];
      }
      if (target.type === "LEADS") {
        return [{ target: { type: "lead" as const, id: target.id }, title: hit.title }];
      }
      if (target.type === "DEALS") {
        return [{ target: { type: "deal" as const, id: target.id }, title: hit.title }];
      }
      return [];
    }) || [];
  const selected = value ? JSON.stringify(value) : "";
  const options = [
    { value: "", label: t("crm.calendar.record") },
    ...(value && !targets.some((row) => JSON.stringify(row.target) === selected)
      ? [
          {
            value: selected,
            label: selectedRecord.data?.title || title || t("crm.calendar.record"),
          },
        ]
      : []),
    ...targets.map((row) => ({ value: JSON.stringify(row.target), label: row.title })),
  ];
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t("crm.search.title")}</Label>
      <Input
        id={id}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        disabled={disabled}
        maxLength={120}
      />
      {results.isError && <ImportError error={results.error} />}
      {selectedRecord.isError && <ImportError error={selectedRecord.error} />}
      <ImportSelect
        id={id + "-result"}
        label={t("crm.calendar.record")}
        value={selected}
        disabled={disabled || results.isFetching}
        options={options}
        onChange={(next) => {
          if (!next && onClear) {
            setTitle("");
            onClear();
            return;
          }
          const row = targets.find((row) => JSON.stringify(row.target) === next);
          if (row) {
            setTitle(row.title);
            onChange(row.target);
          }
        }}
      />
    </div>
  );
}
