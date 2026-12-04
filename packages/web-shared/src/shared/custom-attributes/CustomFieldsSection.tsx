import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React from "react";
import { Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { Checkbox } from "@corely/ui";
import { Input } from "@corely/ui";
import { Label } from "@corely/ui";
import { useTranslation } from "react-i18next";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import type { CustomFieldDefinition, CustomizableEntityType } from "@corely/contracts";
import {
  useCustomFieldDefinitions,
  useCustomFieldLayout,
  useEntityCustomFieldValues,
} from "./hooks";

interface CustomFieldsSectionProps {
  entityType: CustomizableEntityType;
  entityId?: string;
  mode?: "edit" | "read";
  value?: Record<string, unknown>;
  onChange?: (values: Record<string, unknown>) => void;
  definitionSource?: Pick<
    CustomFieldDefinition,
    "id" | "key" | "label" | "type" | "isActive" | "options"
  >[];
  moneyCurrency?: string;
}

function isMoneyLikeValue(value: unknown): value is { amountCents: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "amountCents" in value &&
    typeof (value as { amountCents?: unknown }).amountCents === "number"
  );
}

function toDisplayValue(value: unknown): string {
  if (value == null) {
    return "-";
  }
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

export function CustomFieldsSection({
  entityType,
  entityId,
  mode = "edit",
  value,
  onChange,
  definitionSource,
  moneyCurrency,
}: CustomFieldsSectionProps) {
  const uiCopy = useUiCopy("ui.shared-custom-attributes-customfieldssection");
  const { t, i18n } = useTranslation();
  const { data: fetchedDefinitions = [], isLoading: isDefinitionsLoading } =
    useCustomFieldDefinitions(definitionSource ? undefined : entityType);
  const definitions = definitionSource ?? fetchedDefinitions;
  const { data: layout } = useCustomFieldLayout(definitionSource ? undefined : entityType);
  const { data: entityValuesResponse, isLoading: isEntityValuesLoading } =
    useEntityCustomFieldValues(
      !definitionSource && entityId ? { entityType, entityId } : undefined
    );

  const [localValues, setLocalValues] = React.useState<Record<string, unknown>>({});

  React.useEffect(() => {
    if (value) {
      setLocalValues(value);
      return;
    }
    if (entityValuesResponse?.values) {
      setLocalValues(entityValuesResponse.values);
    }
  }, [value, entityValuesResponse]);

  const currentValues = value ?? localValues;

  const updateValue = (fieldId: string, fieldKey: string, nextValue: unknown) => {
    const next = {
      ...currentValues,
      [fieldId]: nextValue,
      ...(!definitionSource ? { [fieldKey]: nextValue } : {}),
    };
    if (!value) {
      setLocalValues(next);
    }
    onChange?.(next);
  };

  if (isDefinitionsLoading || isEntityValuesLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("common.customFields")}</CardTitle>
        </CardHeader>
        <CardContent>
          <LoadingSkeleton label={t("common.loading")} variant="form" />
        </CardContent>
      </Card>
    );
  }

  const activeDefinitions = definitions.filter((definition) => definition.isActive);
  if (activeDefinitions.length === 0) {
    return null;
  }

  const orderedDefinitions = (() => {
    const order = layout?.layout?.sections?.flatMap((section) => section.fieldKeys) ?? [];
    const byKey = new Map(activeDefinitions.map((definition) => [definition.key, definition]));
    const ordered: typeof activeDefinitions = [];

    for (const key of order) {
      const definition = byKey.get(key);
      if (definition) {
        ordered.push(definition);
        byKey.delete(key);
      }
    }

    return [...ordered, ...Array.from(byKey.values())];
  })();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("common.customFields")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {orderedDefinitions.map((definition) => {
          const raw = currentValues[definition.id] ?? currentValues[definition.key];
          const key = definition.id;
          const currency =
            isMoneyLikeValue(raw) && "currency" in raw && typeof raw.currency === "string"
              ? raw.currency
              : moneyCurrency;
          const inputId = "custom-" + entityType + "-" + (entityId ?? "new") + "-" + key;

          if (mode === "read") {
            return (
              <div key={key} className="space-y-1">
                <Label data-testid={`custom-field-label-${definition.key}`}>
                  {definition.label}
                </Label>
                <div
                  className="text-sm text-muted-foreground [overflow-wrap:anywhere]"
                  data-testid={`custom-field-value-${definition.key}`}
                >
                  {isMoneyLikeValue(raw) &&
                  "currency" in raw &&
                  typeof raw.currency === "string" &&
                  /^[A-Z]{3}$/.test(raw.currency)
                    ? new Intl.NumberFormat(i18n.language, {
                        style: "currency",
                        currency: raw.currency,
                      }).format(raw.amountCents / 100)
                    : definition.type === "BOOLEAN" && typeof raw === "boolean"
                      ? t(raw ? "common.yesLabel" : "common.noLabel")
                      : definition.type === "DATE" &&
                          typeof raw === "string" &&
                          !Number.isNaN(Date.parse(raw))
                        ? new Intl.DateTimeFormat(i18n.language, {
                            timeZone: "UTC",
                            dateStyle: "medium",
                          }).format(new Date(raw))
                        : toDisplayValue(raw)}
                </div>
              </div>
            );
          }

          switch (definition.type) {
            case "NUMBER":
              return (
                <div key={key} className="space-y-1">
                  <Label htmlFor={inputId}>{definition.label}</Label>
                  <Input
                    id={inputId}
                    type="number"
                    value={raw == null ? "" : String(raw)}
                    onChange={(event) =>
                      updateValue(
                        definition.id,
                        definition.key,
                        event.target.value === "" ? null : Number(event.target.value)
                      )
                    }
                    data-testid={`custom-field-input-${definition.key}`}
                  />
                </div>
              );
            case "DATE":
              return (
                <div key={key} className="space-y-1">
                  <Label htmlFor={inputId}>{definition.label}</Label>
                  <Input
                    id={inputId}
                    type="date"
                    className="[color-scheme:light] dark:[color-scheme:dark]"
                    value={raw == null ? "" : String(raw).slice(0, 10)}
                    onChange={(event) =>
                      updateValue(definition.id, definition.key, event.target.value)
                    }
                    data-testid={`custom-field-input-${definition.key}`}
                  />
                </div>
              );
            case "BOOLEAN":
              return (
                <div key={key} className="flex items-center gap-2">
                  <Checkbox
                    id={inputId}
                    checked={Boolean(raw)}
                    onCheckedChange={(checked) =>
                      updateValue(definition.id, definition.key, checked === true)
                    }
                    data-testid={`custom-field-input-${definition.key}`}
                  />
                  <Label className="flex min-h-11 items-center" htmlFor={inputId}>
                    {definition.label}
                  </Label>
                </div>
              );
            case "SELECT":
              return (
                <div key={key} className="space-y-1">
                  <Label htmlFor={inputId}>{definition.label}</Label>
                  <Select
                    value={raw == null ? "" : String(raw)}
                    onValueChange={(nextValue) =>
                      updateValue(
                        definition.id,
                        definition.key,
                        (definition.options ?? []).find((option) => String(option) === nextValue) ??
                          nextValue
                      )
                    }
                  >
                    <SelectTrigger
                      id={inputId}
                      data-testid={`custom-field-input-${definition.key}`}
                    >
                      <SelectValue placeholder={uiCopy("select")} />
                    </SelectTrigger>
                    <SelectContent>
                      {(definition.options ?? []).map((option) => (
                        <SelectItem key={String(option)} value={String(option)}>
                          {String(option)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            case "MONEY":
              return (
                <div key={key} className="space-y-1">
                  <Label htmlFor={inputId}>
                    {definition.label}
                    {currency ? " (" + currency + ")" : ""}
                  </Label>
                  <Input
                    id={inputId}
                    step={0.01}
                    type="number"
                    value={isMoneyLikeValue(raw) ? String(raw.amountCents / 100) : ""}
                    onChange={(event) => {
                      const amount = Number(event.target.value || 0);
                      updateValue(definition.id, definition.key, {
                        amountCents: Math.round(amount * 100),
                        ...(typeof raw === "object" && raw !== null && "currency" in raw
                          ? { currency: raw.currency }
                          : moneyCurrency
                            ? { currency: moneyCurrency }
                            : {}),
                      });
                    }}
                    data-testid={`custom-field-input-${definition.key}`}
                  />
                  {definitionSource && (
                    <>
                      <Label htmlFor={inputId + "-currency"}>{t("common.currencyLabel")}</Label>
                      <Input
                        id={inputId + "-currency"}
                        maxLength={3}
                        value={currency ?? ""}
                        onChange={(event) =>
                          updateValue(definition.id, definition.key, {
                            amountCents: isMoneyLikeValue(raw) ? raw.amountCents : 0,
                            currency: event.target.value.toUpperCase(),
                          })
                        }
                      />
                    </>
                  )}
                </div>
              );
            case "MULTI_SELECT":
              return (
                <div key={key} className="space-y-2">
                  <Label id={inputId + "-label"}>{definition.label}</Label>
                  <div
                    role="group"
                    aria-labelledby={inputId + "-label"}
                    className="rounded-md border border-border p-3 space-y-2"
                  >
                    {(definition.options ?? []).map((option, optionIndex) => {
                      const arrayValue = Array.isArray(raw) ? (raw as unknown[]) : [];
                      const selected = arrayValue.includes(option);
                      return (
                        <div key={String(option)} className="flex items-center gap-2">
                          <Checkbox
                            id={inputId + "-" + optionIndex}
                            aria-label={String(option)}
                            checked={selected}
                            onCheckedChange={(checked) => {
                              const next = new Set(arrayValue.map((item) => String(item)));
                              if (checked === true) {
                                next.add(String(option));
                              } else {
                                next.delete(String(option));
                              }
                              updateValue(
                                definition.id,
                                definition.key,
                                (definition.options ?? []).filter((entry) =>
                                  next.has(String(entry))
                                )
                              );
                            }}
                            data-testid={`custom-field-input-${definition.key}`}
                          />
                          <Label
                            className="flex min-h-11 items-center text-sm"
                            htmlFor={inputId + "-" + optionIndex}
                          >
                            {String(option)}
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            case "TEXT":
            default:
              return (
                <div key={key} className="space-y-1">
                  <Label htmlFor={inputId}>{definition.label}</Label>
                  <Input
                    id={inputId}
                    maxLength={definitionSource ? 2000 : undefined}
                    value={raw == null ? "" : String(raw)}
                    onChange={(event) =>
                      updateValue(definition.id, definition.key, event.target.value)
                    }
                    data-testid={`custom-field-input-${definition.key}`}
                  />
                </div>
              );
          }
        })}
      </CardContent>
    </Card>
  );
}
