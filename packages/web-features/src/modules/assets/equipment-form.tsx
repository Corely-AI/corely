import { useState, type FormEvent } from "react";
import { Button, Input, Label } from "@corely/ui";
import {
  AssetIdentifierSchema,
  EquipmentConditionSchema,
  EquipmentLifecycleStatusSchema,
  type CreateEquipment,
  type Equipment,
} from "@corely/contracts";
import type { AssetsCopy, AssetsErrorKind } from "./assets-copy";

export type EquipmentFormValues = Record<
  | "assetTag"
  | "serialNumber"
  | "name"
  | "category"
  | "description"
  | "location"
  | "warrantyStartDate"
  | "warrantyEndDate"
  | "warrantyNote",
  string
> & { condition: Equipment["condition"]; status: Equipment["status"] };

export function equipmentFormValues(equipment?: Equipment): EquipmentFormValues {
  return {
    assetTag: equipment?.assetTag ?? "",
    serialNumber: equipment?.serialNumber ?? "",
    name: equipment?.name ?? "",
    category: equipment?.category ?? "",
    description: equipment?.description ?? "",
    location: equipment?.location ?? "",
    condition: equipment?.condition ?? "GOOD",
    status: equipment?.status ?? "IN_SERVICE",
    warrantyStartDate: equipment?.warrantyStartDate ?? "",
    warrantyEndDate: equipment?.warrantyEndDate ?? "",
    warrantyNote: equipment?.warrantyNote ?? "",
  };
}

const optional = (value: string) => value.trim() || null;

/** `null` when the values cannot be a valid equipment record. */
export function equipmentFields(values: EquipmentFormValues): Required<CreateEquipment> | null {
  const serial = optional(values.serialNumber);
  if (
    !AssetIdentifierSchema.safeParse(values.assetTag).success ||
    (serial !== null && !AssetIdentifierSchema.safeParse(serial).success) ||
    !values.name.trim() ||
    (values.warrantyStartDate &&
      values.warrantyEndDate &&
      values.warrantyStartDate > values.warrantyEndDate)
  ) {
    return null;
  }
  return {
    assetTag: values.assetTag.trim(),
    serialNumber: serial,
    name: values.name.trim(),
    category: optional(values.category),
    description: optional(values.description),
    location: optional(values.location),
    condition: values.condition,
    status: values.status,
    warrantyStartDate: optional(values.warrantyStartDate),
    warrantyEndDate: optional(values.warrantyEndDate),
    warrantyNote: optional(values.warrantyNote),
  };
}

export function afterEquipmentFieldEdit(
  error: AssetsErrorKind | "",
  previous: EquipmentFormValues,
  next: EquipmentFormValues
): AssetsErrorKind | "" {
  if (
    error === "invalid" ||
    (error === "duplicateTag" && previous.assetTag !== next.assetTag) ||
    (error === "duplicateSerial" && previous.serialNumber !== next.serialNumber)
  ) {
    return "";
  }
  return error;
}

const selectClass = "h-10 w-full rounded-md border bg-background px-3";

export function EquipmentForm({
  t,
  values,
  onChange,
  busy,
  error,
  submitLabel,
  onSubmit,
  onCancel,
  onReload,
}: {
  t: AssetsCopy;
  values: EquipmentFormValues;
  onChange: (values: EquipmentFormValues) => void;
  busy: boolean;
  error: AssetsErrorKind | "";
  submitLabel: string;
  onSubmit: (fields: Required<CreateEquipment>) => void;
  onCancel: () => void;
  /** Offered on a stale-version conflict; entered values are kept. */
  onReload?: () => void;
}) {
  const [invalid, setInvalid] = useState(false);
  const set = (name: keyof EquipmentFormValues) => (event: { target: { value: string } }) => {
    setInvalid(false);
    onChange({ ...values, [name]: event.target.value });
  };
  function submit(event: FormEvent) {
    event.preventDefault();
    const fields = equipmentFields(values);
    setInvalid(!fields);
    if (fields) {
      onSubmit(fields);
    }
  }
  const message = invalid ? t.invalidForm : error ? t[error] : "";
  return (
    <form
      aria-label={submitLabel}
      className="grid max-w-3xl gap-4 rounded-lg border p-4 sm:grid-cols-2"
      onSubmit={submit}
      noValidate
    >
      <div className="grid gap-1">
        <Label htmlFor="equipment-tag">{t.assetTag}</Label>
        <Input
          id="equipment-tag"
          maxLength={64}
          aria-describedby="equipment-tag-hint"
          value={values.assetTag}
          onChange={set("assetTag")}
        />
        <p id="equipment-tag-hint" className="text-xs text-muted-foreground">
          {t.assetTagHint}
        </p>
      </div>
      <div className="grid content-start gap-1">
        <Label htmlFor="equipment-serial">{t.serialNumber}</Label>
        <Input
          id="equipment-serial"
          maxLength={64}
          value={values.serialNumber}
          onChange={set("serialNumber")}
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="equipment-name">{t.name}</Label>
        <Input id="equipment-name" maxLength={120} value={values.name} onChange={set("name")} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="equipment-category">{t.category}</Label>
        <Input
          id="equipment-category"
          maxLength={80}
          value={values.category}
          onChange={set("category")}
        />
      </div>
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="equipment-location">{t.location}</Label>
        <Input
          id="equipment-location"
          maxLength={120}
          aria-describedby="equipment-location-hint"
          value={values.location}
          onChange={set("location")}
        />
        <p id="equipment-location-hint" className="text-xs text-muted-foreground">
          {t.locationHint}
        </p>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="equipment-condition">{t.condition}</Label>
        <select
          id="equipment-condition"
          className={selectClass}
          value={values.condition}
          onChange={set("condition")}
        >
          {EquipmentConditionSchema.options.map((value) => (
            <option key={value} value={value}>
              {t[`condition${value}`]}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="equipment-status">{t.status}</Label>
        <select
          id="equipment-status"
          className={selectClass}
          value={values.status}
          onChange={set("status")}
        >
          {EquipmentLifecycleStatusSchema.options.map((value) => (
            <option key={value} value={value}>
              {t[`status${value}`]}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="equipment-warranty-start">{t.warrantyStart}</Label>
        <Input
          id="equipment-warranty-start"
          type="date"
          value={values.warrantyStartDate}
          onChange={set("warrantyStartDate")}
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="equipment-warranty-end">{t.warrantyEnd}</Label>
        <Input
          id="equipment-warranty-end"
          type="date"
          value={values.warrantyEndDate}
          onChange={set("warrantyEndDate")}
        />
      </div>
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="equipment-warranty-note">{t.warrantyNote}</Label>
        <Input
          id="equipment-warranty-note"
          maxLength={280}
          value={values.warrantyNote}
          onChange={set("warrantyNote")}
        />
      </div>
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="equipment-description">{t.description}</Label>
        <textarea
          id="equipment-description"
          className="min-h-24 w-full rounded-md border bg-background px-3 py-2"
          maxLength={1000}
          value={values.description}
          onChange={set("description")}
        />
      </div>
      {message && (
        <div role="alert" className="space-y-2 text-sm text-destructive sm:col-span-2">
          <p>{message}</p>
          {error === "conflict" && onReload && !invalid && (
            <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
