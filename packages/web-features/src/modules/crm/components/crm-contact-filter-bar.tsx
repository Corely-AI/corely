import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import { Badge, Button, Input, ToggleGroup, ToggleGroupItem } from "@corely/ui";
import { CrmEmailPermissionBasisSchema, type CrmEmailPermissionBasis } from "@corely/contracts";
import { useCustomFieldDefinitions } from "@corely/web-shared/shared/custom-attributes";
import {
  addTagFilter,
  contactFilterIsNarrowed,
  emptyContactFilterDraft,
  isCompleteFieldFilter,
  maxFieldFilters,
  maxTagFilters,
  type ContactFilterDraft,
} from "../lib/crm-contact-filter";

type Props = { value: ContactFilterDraft; onChange: (value: ContactFilterDraft) => void };

/** Tag, custom field and email permission filters for the people list. */
export function CrmContactFilterBar({ value, onChange }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const [tag, setTag] = useState("");
  // Field keys are suggestions only; users may type any key when definitions are unavailable.
  const definitions = useCustomFieldDefinitions("party");
  const keys = (Array.isArray(definitions.data) ? definitions.data : [])
    .filter((field) => field.isActive)
    .map((field) => ({ key: field.key, label: field.label }));
  const addTag = () => {
    const tags = addTagFilter(value.tags, tag);
    if (tags.length !== value.tags.length) {
      onChange({ ...value, tags });
    }
    setTag("");
  };
  const setField = (index: number, patch: Partial<{ key: string; value: string }>) =>
    onChange({
      ...value,
      fields: value.fields.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    });
  return (
    <div className="w-full space-y-4" role="group" aria-label={t("crm.audience.filters")}>
      <div className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-start">
        <div className="min-w-0 space-y-2 lg:flex-1">
          <label className="block text-sm font-medium" htmlFor={id + "-tag"}>
            {t("crm.audience.tags")}
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id + "-tag"}
              className="min-w-0 flex-1 sm:max-w-xs"
              value={tag}
              maxLength={64}
              placeholder={t("crm.audience.addTag")}
              disabled={value.tags.length >= maxTagFilters}
              onChange={(event) => setTag(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addTag();
                }
              }}
            />
            <Button type="button" variant="outline" disabled={!tag.trim()} onClick={addTag}>
              {t("crm.audience.addTagButton")}
            </Button>
          </div>
          {value.tags.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t("crm.audience.selectedTags")}>
              {value.tags.map((item) => (
                <li key={item}>
                  <Badge variant="secondary" className="gap-1 py-1 pl-3 pr-1">
                    <span className="break-all">{item}</span>
                    <button
                      type="button"
                      className="inline-flex size-6 items-center justify-center rounded-full hover:bg-background focus-visible:outline-ring"
                      aria-label={t("crm.audience.removeTag", { tag: item })}
                      onClick={() =>
                        onChange({ ...value, tags: value.tags.filter((entry) => entry !== item) })
                      }
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          {value.tags.length > 1 && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              className="justify-start"
              aria-label={t("crm.audience.tagMatch")}
              value={value.tagMatch}
              onValueChange={(match) => {
                if (match === "any" || match === "all") {
                  onChange({ ...value, tagMatch: match });
                }
              }}
            >
              <ToggleGroupItem value="any">{t("crm.audience.matchAny")}</ToggleGroupItem>
              <ToggleGroupItem value="all">{t("crm.audience.matchAll")}</ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
        <div className="min-w-0 space-y-2 lg:flex-1">
          <p className="text-sm font-medium" id={id + "-permission"}>
            {t("crm.audience.permission.title")}
          </p>
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            className="flex-wrap justify-start"
            aria-labelledby={id + "-permission"}
            value={value.permission}
            onValueChange={(selected) =>
              onChange({
                ...value,
                permission: CrmEmailPermissionBasisSchema.options.filter((basis) =>
                  selected.includes(basis)
                ),
              })
            }
          >
            {CrmEmailPermissionBasisSchema.options.map((basis: CrmEmailPermissionBasis) => (
              <ToggleGroupItem key={basis} value={basis}>
                {t("crm.audience.permission.basis." + basis)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("crm.audience.fields")}</p>
        <datalist id={id + "-keys"}>
          {keys.map((field) => (
            <option key={field.key} value={field.key}>
              {field.label}
            </option>
          ))}
        </datalist>
        {value.fields.map((row, index) => {
          const invalid = (row.key || row.value) && !isCompleteFieldFilter(row);
          return (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <Input
                className="min-w-0 flex-1 sm:max-w-48"
                aria-label={t("crm.audience.fieldKey")}
                placeholder={t("crm.audience.fieldKey")}
                list={id + "-keys"}
                value={row.key}
                aria-invalid={invalid ? true : undefined}
                onChange={(event) => setField(index, { key: event.target.value })}
              />
              <span aria-hidden="true">=</span>
              <Input
                className="min-w-0 flex-1 sm:max-w-64"
                aria-label={t("crm.audience.fieldValue")}
                placeholder={t("crm.audience.fieldValue")}
                value={row.value}
                maxLength={500}
                aria-invalid={invalid ? true : undefined}
                onChange={(event) => setField(index, { value: event.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("crm.audience.removeField")}
                onClick={() =>
                  onChange({ ...value, fields: value.fields.filter((_, at) => at !== index) })
                }
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        {value.fields.some((row) => (row.key || row.value) && !isCompleteFieldFilter(row)) && (
          <p className="text-xs text-muted-foreground">{t("crm.audience.fieldHelp")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={value.fields.length >= maxFieldFilters}
            onClick={() =>
              onChange({ ...value, fields: [...value.fields, { key: "", value: "" }] })
            }
          >
            <Plus className="size-4" aria-hidden="true" />
            {t("crm.audience.addField")}
          </Button>
          {(contactFilterIsNarrowed(value) || value.fields.length > 0) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(emptyContactFilterDraft())}
            >
              {t("crm.audience.clearFilters")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
