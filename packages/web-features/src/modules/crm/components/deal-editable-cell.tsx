import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { EditDealCellSchema, type DealDto, type EditDealCell } from "@corely/contracts";
import { Button, Input } from "@corely/ui";
import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { dealQueryKeys } from "../hooks/useDeal";

type DealPage = { deals: DealDto[]; nextCursor?: string };

export function DealEditableCell({
  deal,
  field,
  enabled,
  onEditingChange,
  children,
}: {
  deal: DealDto;
  field: EditDealCell["field"];
  enabled: boolean;
  onEditingChange?: (field: EditDealCell["field"], editing: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const restoreFocus = useRef(false);
  const [value, setValue] = useState("");
  const [validation, setValidation] = useState(false);
  const request = useRef<{ signature: string; key: string }>();
  const expectedVersion = useRef(deal.version ?? 0);

  function finishEditing() {
    restoreFocus.current = true;
    setEditing(false);
    onEditingChange?.(field, false);
  }

  const mutation = useMutation({
    mutationFn: (input: EditDealCell) => crmApi.editDealCell(deal.id, input),
    onMutate: () => ({
      listKey: workspaceQueryKeys.deals.list({}, activeWorkspaceId).slice(0, -1),
    }),
    onSuccess: async (updated, _input, context) => {
      const detailKey = dealQueryKeys.detail(updated.id);
      const list = { queryKey: context.listKey };
      await Promise.all([
        client.cancelQueries({ queryKey: detailKey, exact: true }),
        client.cancelQueries(list),
      ]);

      const replace = (previous: DealDto) =>
        previous.id === updated.id && (previous.version ?? 0) <= (updated.version ?? 0)
          ? updated
          : previous;
      const patchPage = (page: DealPage) => ({ ...page, deals: page.deals.map(replace) });
      client.setQueryData<DealDto>(detailKey, (previous) => previous && replace(previous));
      client.setQueriesData<DealPage | InfiniteData<DealPage>>(list, (previous) => {
        if (previous && "pages" in previous) {
          return { ...previous, pages: previous.pages.map(patchPage) };
        }
        return previous && "deals" in previous ? patchPage(previous) : previous;
      });
      finishEditing();
    },
    onSettled: () => {
      void client.invalidateQueries();
    },
  });
  useEffect(() => {
    if (!editing && !mutation.isPending && restoreFocus.current) {
      trigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [editing, mutation.isPending]);
  const label =
    field === "amountCents"
      ? t("crm.table.amountInput", { currency: deal.currency })
      : t(`crm.table.fields.${field}`);
  function cancel() {
    if (mutation.isPending) {
      return;
    }
    finishEditing();
    mutation.reset();
    request.current = undefined;
  }
  function save() {
    if (mutation.isPending) {
      return;
    }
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
          className="[color-scheme:light] dark:[color-scheme:dark]"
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
    <div className="flex min-w-0 items-center gap-2">
      {children}
      {enabled && deal.status === "OPEN" && (
        <Button
          ref={trigger}
          disabled={mutation.isPending}
          size="icon"
          variant="ghost"
          aria-label={t("crm.table.editField", { field: label, title: deal.title })}
          onClick={() => {
            expectedVersion.current = deal.version ?? 0;
            setValue(String(deal[field] ?? ""));
            setEditing(true);
            onEditingChange?.(field, true);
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
