import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EditDealCellSchema, type DealDto, type EditDealCell } from "@corely/contracts";
import { Button, Input } from "@corely/ui";
import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import { crmApi } from "@corely/web-shared/lib/crm-api";

export function DealEditableCell({
  deal,
  field,
  enabled,
  children,
}: {
  deal: DealDto;
  field: EditDealCell["field"];
  enabled: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!editing && restoreFocus.current) {
      trigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [editing]);
  const [value, setValue] = useState("");
  const [validation, setValidation] = useState(false);
  const request = useRef<{ signature: string; key: string }>();
  const expectedVersion = useRef(deal.version ?? 0);
  const mutation = useMutation({
    mutationFn: (input: EditDealCell) => crmApi.editDealCell(deal.id, input),
    onSuccess: () => {
      restoreFocus.current = true;
      setEditing(false);
    },
    onSettled: () => {
      void client.invalidateQueries();
    },
  });
  const label =
    field === "amountCents"
      ? t("crm.table.amountInput", { currency: deal.currency })
      : t(`crm.table.fields.${field}`);
  function cancel() {
    if (mutation.isPending) {
      return;
    }
    restoreFocus.current = true;
    setEditing(false);
    mutation.reset();
    request.current = undefined;
  }
  function save() {
    const raw =
      field === "title"
        ? value
        : value === ""
          ? null
          : field === "expectedCloseDate"
            ? value
            : Number(value);
    const signature = JSON.stringify([deal.id, field, raw, expectedVersion.current]);
    if (request.current?.signature !== signature) {
      request.current = { signature, key: crypto.randomUUID() };
    }
    const input = EditDealCellSchema.safeParse({
      field,
      value: raw,
      expectedVersion: expectedVersion.current,
      idempotencyKey: request.current.key,
    });
    if (!input.success) {
      setValidation(true);
      return;
    }
    setValidation(false);
    mutation.mutate(input.data);
  }
  if (editing) {
    return (
      <form
        className="min-w-52 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }}
      >
        <p className="text-sm font-medium">{label}</p>
        <Input
          autoFocus
          aria-label={label}
          value={value}
          disabled={mutation.isPending}
          type={field === "expectedCloseDate" ? "date" : field === "title" ? "text" : "number"}
          min={field === "title" || field === "expectedCloseDate" ? undefined : 0}
          max={field === "probability" ? 100 : undefined}
          step={1}
          maxLength={field === "title" ? 300 : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setValidation(false);
          }}
        />
        {validation && (
          <p role="alert" className="text-sm text-destructive">
            {t("crm.table.invalidValue")}
          </p>
        )}
        {mutation.isError && (
          <p role="alert" className="text-sm text-destructive max-w-72">
            {normalizeError(mutation.error).detail}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={mutation.isPending}>
            {t(mutation.isPending ? "common.saving" : "common.save")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={mutation.isPending}
            onClick={cancel}
          >
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-2">
      {children}
      {enabled && deal.status === "OPEN" && (
        <Button
          ref={trigger}
          size="icon"
          variant="ghost"
          aria-label={t("crm.table.editField", { field: label, title: deal.title })}
          onClick={() => {
            expectedVersion.current = deal.version ?? 0;
            setValue(String(deal[field] ?? ""));
            setEditing(true);
            setValidation(false);
            request.current = undefined;
            mutation.reset();
          }}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
