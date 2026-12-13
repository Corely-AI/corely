import {
  BudgetDraftSchema,
  BudgetPublishSchema,
  type BudgetDraft,
  type BudgetPublish,
  type BudgetVersion,
} from "@corely/contracts";
import { Button, Input, Label } from "@corely/ui";
import { useState, type FormEvent } from "react";
import type { BudgetCopy } from "./budget-copy";

type AllocationField = {
  key: string;
  category: string;
  dimension: "workspace" | "team" | "location";
  target: string;
  amount: string;
};

const blank = (): AllocationField => ({
  key: crypto.randomUUID(),
  category: "",
  dimension: "workspace",
  target: "",
  amount: "",
});

function toCents(value: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) {
    return Number.NaN;
  }
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export function BudgetDraftEditor({
  copy,
  version,
  busy,
  onFocus,
  onSave,
}: {
  copy: BudgetCopy;
  version?: BudgetVersion;
  busy: boolean;
  onFocus: () => void;
  onSave: (input: BudgetDraft) => void;
}) {
  const [rows, setRows] = useState<AllocationField[]>(
    () =>
      version?.allocations.map((row) => ({
        category: row.category,
        dimension: row.dimension,
        key: crypto.randomUUID(),
        target: row.target ?? "",
        amount: (row.amountCents / 100).toFixed(2),
      })) ?? [blank()]
  );
  const [invalid, setInvalid] = useState(false);
  const update = (key: string, patch: Partial<AllocationField>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const result = BudgetDraftSchema.safeParse({
      expectedVersion: version?.version ?? 0,
      reason: fields.get("reason"),
      allocations: rows.map(({ category, dimension, target, amount }) => ({
        category,
        dimension,
        amountCents: toCents(amount),
        ...(dimension !== "workspace" ? { target } : {}),
      })),
    });
    setInvalid(!result.success);
    if (result.success) {
      onSave(result.data);
    }
  };

  return (
    <form
      className="space-y-4 rounded-lg border bg-card p-4 sm:p-5"
      onFocusCapture={onFocus}
      onSubmit={submit}
    >
      <h2 className="text-lg font-semibold">{copy.draftChanges}</h2>
      {rows.map((row, index) => (
        <fieldset key={row.key} className="grid gap-3 border-b pb-3 sm:grid-cols-2 xl:grid-cols-4">
          <legend className="sr-only">
            {copy.allocations} {index + 1}
          </legend>
          <Label className="space-y-1">
            <span>{copy.category}</span>
            <Input
              required
              maxLength={100}
              value={row.category}
              onChange={(event) => update(row.key, { category: event.target.value })}
            />
          </Label>
          <Label className="space-y-1">
            <span>{copy.scope}</span>
            <select
              className="h-10 w-full rounded-md border bg-background px-2 text-sm"
              value={row.dimension}
              onChange={(event) => {
                const dimension = event.target.value;
                if (dimension === "workspace" || dimension === "team" || dimension === "location") {
                  update(row.key, { dimension });
                }
              }}
            >
              <option value="workspace">{copy.workspace}</option>
              <option value="team">{copy.team}</option>
              <option value="location">{copy.location}</option>
            </select>
          </Label>
          {row.dimension !== "workspace" && (
            <Label className="space-y-1">
              <span>{copy.target}</span>
              <Input
                required
                maxLength={100}
                value={row.target}
                onChange={(event) => update(row.key, { target: event.target.value })}
              />
            </Label>
          )}
          <Label className="space-y-1">
            <span>{copy.amount}</span>
            <Input
              required
              inputMode="decimal"
              maxLength={18}
              value={row.amount}
              onChange={(event) => update(row.key, { amount: event.target.value })}
            />
          </Label>
          <Button
            type="button"
            className="self-end justify-self-start"
            variant="ghost"
            disabled={rows.length === 1}
            onClick={() => setRows((current) => current.filter((entry) => entry.key !== row.key))}
          >
            {copy.remove}
          </Button>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={rows.length >= 100}
        onClick={() => setRows((current) => [...current, blank()])}
      >
        {copy.add}
      </Button>
      <Label className="block max-w-xl space-y-1">
        <span>{copy.reason}</span>
        <Input required name="reason" maxLength={500} />
      </Label>
      {invalid && (
        <p role="alert" className="text-sm text-destructive">
          {copy.invalid}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {copy.save}
      </Button>
    </form>
  );
}

export function BudgetPublishEditor({
  copy,
  version,
  firstDate,
  busy,
  onPublish,
}: {
  copy: BudgetCopy;
  version: BudgetVersion;
  firstDate: string;
  busy: boolean;
  onPublish: (input: BudgetPublish) => void;
}) {
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-[auto_minmax(12rem,1fr)_auto] sm:items-end sm:p-5"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const result = BudgetPublishSchema.safeParse({
          expectedVersion: version.version,
          reason: fields.get("reason"),
          effectiveFrom: fields.get("effectiveFrom"),
        });
        setInvalid(!result.success);
        if (result.success) {
          onPublish(result.data);
        }
      }}
    >
      <Label className="space-y-1">
        <span>{copy.effective}</span>
        <Input name="effectiveFrom" type="date" min={firstDate} defaultValue={firstDate} required />
      </Label>
      <Label className="min-w-0 flex-1 space-y-1">
        <span>{copy.reason}</span>
        <Input name="reason" required maxLength={500} />
      </Label>
      <Button type="submit" disabled={busy}>
        {copy.publish}
      </Button>
      {invalid && (
        <p role="alert" className="w-full text-sm text-destructive">
          {copy.invalid}
        </p>
      )}
    </form>
  );
}
