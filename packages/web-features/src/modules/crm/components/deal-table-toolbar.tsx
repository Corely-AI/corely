import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  DealTableColumnSchema,
  DealSortFieldSchema,
  DealTableStateSchema,
  type DealSavedView,
  type DealTableState,
  type PipelineStage,
} from "@corely/contracts";
import { Button, Input, Label } from "@corely/ui";
import { normalizeError } from "@corely/api-client";
import { crmDealViewsApi } from "@corely/web-shared/lib/crm-deal-views-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

type ViewCommand = { signature: string; key: string; id: string };

function readPendingViewCommand(storageKey: string): ViewCommand | undefined {
  try {
    const pending: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (
      pending &&
      typeof pending === "object" &&
      "signature" in pending &&
      typeof pending.signature === "string" &&
      "key" in pending &&
      typeof pending.key === "string" &&
      "id" in pending &&
      typeof pending.id === "string"
    ) {
      return { signature: pending.signature, key: pending.key, id: pending.id };
    }
  } catch {
    // Use in-memory replay when browser storage is unavailable.
  }
}

export function DealTableToolbar({
  state,
  onChange,
  selectedId,
  stages,
}: {
  state: DealTableState;
  onChange: (state: DealTableState, viewId?: string) => void;
  selectedId: string;
  stages: PipelineStage[];
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const location = useLocation();
  const tableScope = useRef<object>();
  useLayoutEffect(() => {
    tableScope.current = {};
    return () => {
      tableScope.current = undefined;
    };
  }, [location.key, activeWorkspaceId, state.pipelineId]);
  const { data: access } = useEffectivePermissions();
  const canShare = hasPermission(access?.permissions, "crm.views.manage");
  const key = withWorkspace(["crm-deal-views"], activeWorkspaceId);
  const views = useQuery({
    queryKey: key,
    queryFn: crmDealViewsApi.list,
    meta: { persist: false },
  });
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const storageKey = JSON.stringify([...key, "pending-command"]);
  const replay = useRef<ViewCommand>();
  const selected = views.data?.find((view) => `${view.visibility}:${view.id}` === selectedId);
  const writable = !!selected && (selected.visibility === "PERSONAL" || canShare);
  const mutation = useMutation({
    mutationFn: async (operation: "create" | "update" | "delete") => {
      const signature = JSON.stringify([
        activeWorkspaceId,
        operation,
        name,
        shared,
        selectedId,
        selected?.version,
        state,
      ]);
      if (replay.current?.signature !== signature) {
        const pending = readPendingViewCommand(storageKey);
        replay.current =
          pending?.signature === signature
            ? pending
            : { signature, key: crypto.randomUUID(), id: crypto.randomUUID() };
      }
      const token = replay.current;
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(token));
      } catch {
        // The mounted toolbar can still replay the request from memory.
      }
      let saved: DealSavedView | null = null;
      if (operation === "delete") {
        if (!selected) {
          throw new Error(t("common.noResults"));
        }
        await crmDealViewsApi.remove(selected.id, {
          visibility: selected.visibility,
          expectedVersion: selected.version,
          idempotencyKey: token.key,
        });
      } else {
        saved = await crmDealViewsApi.save({
          id: operation === "update" && selected ? selected.id : token.id,
          name: operation === "update" && selected ? selected.name : name,
          visibility:
            operation === "update" && selected
              ? selected.visibility
              : shared
                ? "SHARED"
                : "PERSONAL",
          expectedVersion: operation === "update" && selected ? selected.version : 0,
          state,
          idempotencyKey: token.key,
        });
      }
      await client.cancelQueries({ queryKey: key, exact: true });
      const latest = await client.fetchQuery({
        queryKey: key,
        queryFn: crmDealViewsApi.list,
        staleTime: 0,
      });
      return (
        latest.find((view) => view.id === saved?.id && view.visibility === saved?.visibility) ??
        null
      );
    },
    onSuccess: () => {
      replay.current = undefined;
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        // Replay state was already cleared in memory.
      }
    },
  });
  function mutate(operation: "create" | "update" | "delete") {
    if (mutation.isPending) {
      return;
    }
    const scope = tableScope.current;
    mutation.mutate(operation, {
      onSuccess: (saved) => {
        if (tableScope.current === scope) {
          setName("");
          onChange(saved?.state ?? state, saved ? `${saved.visibility}:${saved.id}` : "");
        }
      },
    });
  }
  function choose(view: DealSavedView | undefined) {
    if (view) {
      onChange(view.state, `${view.visibility}:${view.id}`);
    } else {
      onChange(DealTableStateSchema.parse({ pipelineId: state.pipelineId }), "");
    }
    if (!mutation.isPending) {
      mutation.reset();
    }
  }
  const selectClass = "h-10 rounded-md border bg-background px-3 text-sm max-w-full";
  return (
    <section
      className="space-y-4 rounded-lg border p-4 bg-card"
      aria-label={t("crm.table.controls")}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label className="block" htmlFor="deal-view">
            {t("crm.table.savedView")}
          </Label>
          <select
            id="deal-view"
            className={selectClass}
            value={selectedId}
            disabled={views.isPending}
            onChange={(event) =>
              choose(
                views.data?.find((view) => `${view.visibility}:${view.id}` === event.target.value)
              )
            }
          >
            <option value="">{t("crm.table.unsaved")}</option>
            {views.data?.map((view) => (
              <option key={`${view.visibility}:${view.id}`} value={`${view.visibility}:${view.id}`}>
                {view.name} · {t(`crm.table.${view.visibility.toLowerCase()}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1 flex-1 min-w-40">
          <Label className="block" htmlFor="deal-search">
            {t("common.search")}
          </Label>
          <Input
            id="deal-search"
            maxLength={200}
            value={state.filters.q ?? ""}
            onChange={(event) =>
              onChange({ ...state, filters: { ...state.filters, q: event.target.value } })
            }
          />
        </div>
        <div className="space-y-1">
          <Label className="block" htmlFor="deal-status">
            {t("crm.table.fields.status")}
          </Label>
          <select
            id="deal-status"
            className={selectClass}
            value={state.filters.status ?? ""}
            onChange={(event) =>
              onChange({
                ...state,
                filters: {
                  ...state.filters,
                  status: event.target.value
                    ? (event.target.value as "OPEN" | "WON" | "LOST")
                    : undefined,
                },
              })
            }
          >
            <option value="">{t("crm.table.all")}</option>
            {(["OPEN", "WON", "LOST"] as const).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="block" htmlFor="deal-stage">
            {t("crm.table.fields.stageId")}
          </Label>
          <select
            id="deal-stage"
            className={selectClass}
            value={state.filters.stageId ?? ""}
            onChange={(event) =>
              onChange({
                ...state,
                filters: { ...state.filters, stageId: event.target.value || undefined },
              })
            }
          >
            <option value="">{t("crm.table.all")}</option>
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="block" htmlFor="deal-sort">
            {t("crm.table.sort")}
          </Label>
          <select
            id="deal-sort"
            className={selectClass}
            value={state.sortBy}
            onChange={(event) =>
              onChange({ ...state, sortBy: DealSortFieldSchema.parse(event.target.value) })
            }
          >
            {DealSortFieldSchema.options.map((field) => (
              <option key={field} value={field}>
                {t(`crm.table.fields.${field}`)}
              </option>
            ))}
          </select>
        </div>
        <Button
          variant="outline"
          onClick={() =>
            onChange({ ...state, sortDirection: state.sortDirection === "asc" ? "desc" : "asc" })
          }
        >
          {t(`crm.table.${state.sortDirection}`)}
        </Button>
      </div>
      <details>
        <summary className="cursor-pointer text-sm font-medium py-2">
          {t("crm.table.columns")}
        </summary>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {DealTableColumnSchema.options.map((field) => (
            <label key={field} className="flex items-center gap-2 min-h-11 text-sm">
              <input
                type="checkbox"
                disabled={field === "title"}
                checked={state.columns.includes(field)}
                onChange={(event) =>
                  onChange({
                    ...state,
                    columns: event.target.checked
                      ? [...state.columns, field]
                      : state.columns.filter((id) => id !== field),
                  })
                }
              />
              {t(`crm.table.fields.${field}`)}
            </label>
          ))}
        </div>
      </details>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          mutate("create");
        }}
      >
        <div className="space-y-1">
          <Label className="block" htmlFor="deal-view-name">
            {t("crm.table.viewName")}
          </Label>
          <Input
            id="deal-view-name"
            maxLength={80}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {canShare && (
          <label className="flex items-center gap-2 text-sm min-h-11">
            <input
              type="checkbox"
              checked={shared}
              onChange={(event) => setShared(event.target.checked)}
            />
            {t("crm.table.shareTenant")}
          </label>
        )}
        <Button type="submit" variant="outline" disabled={mutation.isPending || !name.trim()}>
          {t("crm.table.saveNew")}
        </Button>
        {writable && (
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => mutate("update")}
          >
            {t("crm.table.updateView")}
          </Button>
        )}
        {writable && (
          <Button
            type="button"
            variant="ghost"
            disabled={mutation.isPending}
            onClick={() => {
              if (window.confirm(t("crm.table.deleteConfirm"))) {
                mutate("delete");
              }
            }}
          >
            {t("crm.table.deleteView")}
          </Button>
        )}
      </form>
      {views.isPending && (
        <p role="status" className="text-sm">
          {t("common.loading")}
        </p>
      )}
      {views.isError && (
        <Button variant="outline" onClick={() => void views.refetch()}>
          {t("common.retry")}
        </Button>
      )}
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {normalizeError(mutation.error).detail}
        </p>
      )}
    </section>
  );
}
