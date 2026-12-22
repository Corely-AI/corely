import { CrmExportDialog } from "./crm-export-dialog";
import { CrmSelect, CrmSelectItem } from "./crm-select";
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
import {
  Button,
  Input,
  Label,
  Checkbox,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@corely/ui";
import { ConfirmDeleteDialog } from "@corely/web-shared/shared/crud";
import { normalizeError } from "@corely/api-client";
import { crmDealViewsApi } from "@corely/web-shared/lib/crm-deal-views-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";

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
  board = false,
}: {
  state: DealTableState;
  onChange: (state: DealTableState, viewId?: string) => void;
  selectedId: string;
  stages: PipelineStage[];
  board?: boolean;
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
  const owners = useQuery({
    queryKey: withWorkspace(["crm", "deal-filter-owners"], activeWorkspaceId),
    queryFn: () => workspacesApi.listMembers(activeWorkspaceId ?? ""),
    enabled: !!activeWorkspaceId,
    retry: false,
    meta: { persist: false },
  });
  const members = owners.data?.members ?? [];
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
  return (
    <section
      className="space-y-4 rounded-lg border p-4 bg-card"
      aria-label={t("crm.table.controls")}
    >
      <CrmExportDialog
        source={{ object: "DEALS", source: { mode: "CURRENT", state } }}
        savedSource={
          selected
            ? {
                mode: "SAVED_VIEW",
                id: selected.id,
                visibility: selected.visibility,
                expectedVersion: selected.version,
              }
            : undefined
        }
      />
      <div className="grid grid-cols-2 items-end gap-3 lg:flex lg:flex-wrap">
        <div className="col-span-2 min-w-0 space-y-1 lg:min-w-40">
          <Label className="block" htmlFor="deal-view">
            {t("crm.table.savedView")}
          </Label>
          <CrmSelect
            id="deal-view"
            className="w-full"
            value={selectedId}
            disabled={views.isPending}
            onValueChange={(selectedValue) =>
              choose(views.data?.find((view) => `${view.visibility}:${view.id}` === selectedValue))
            }
          >
            <CrmSelectItem value="">{t("crm.table.unsaved")}</CrmSelectItem>
            {selectedId && !selected && views.isFetched && (
              <CrmSelectItem value={selectedId} disabled>
                {t("crm.board.savedViewUnavailable")}
              </CrmSelectItem>
            )}
            {views.data?.map((view) => (
              <CrmSelectItem
                key={`${view.visibility}:${view.id}`}
                value={`${view.visibility}:${view.id}`}
              >
                {view.name} · {t(`crm.table.${view.visibility.toLowerCase()}`)}
              </CrmSelectItem>
            ))}
          </CrmSelect>
        </div>
        <div className="col-span-2 min-w-0 space-y-1 lg:flex-1 lg:min-w-40">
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
        <div className="min-w-0 space-y-1 lg:min-w-40">
          <Label className="block" htmlFor="deal-status">
            {t("crm.table.fields.status")}
          </Label>
          <CrmSelect
            id="deal-status"
            className="w-full"
            value={state.filters.status ?? ""}
            onValueChange={(selectedValue) =>
              onChange({
                ...state,
                filters: {
                  ...state.filters,
                  status: selectedValue ? (selectedValue as "OPEN" | "WON" | "LOST") : undefined,
                },
              })
            }
          >
            <CrmSelectItem value="">{t("crm.table.all")}</CrmSelectItem>
            {(["OPEN", "WON", "LOST"] as const).map((value) => (
              <CrmSelectItem key={value} value={value}>
                {t(`crm.deals.status.${value.toLowerCase()}`)}
              </CrmSelectItem>
            ))}
          </CrmSelect>
        </div>
        <div className="min-w-0 space-y-1 lg:min-w-40">
          <Label className="block" htmlFor="deal-stage">
            {t("crm.table.fields.stageId")}
          </Label>
          <CrmSelect
            id="deal-stage"
            className="w-full"
            value={state.filters.stageId ?? ""}
            onValueChange={(selectedValue) =>
              onChange({
                ...state,
                filters: { ...state.filters, stageId: selectedValue || undefined },
              })
            }
          >
            <CrmSelectItem value="">{t("crm.table.all")}</CrmSelectItem>
            {stages.map((stage) => (
              <CrmSelectItem key={stage.id} value={stage.id}>
                {stage.name}
              </CrmSelectItem>
            ))}
          </CrmSelect>
        </div>
        <div className="min-w-0 space-y-1 lg:min-w-40">
          <Label className="block" htmlFor="deal-owner">
            {t("ui.crm-lead-board.owner")}
          </Label>
          <CrmSelect
            id="deal-owner"
            className="w-full"
            value={state.filters.ownerUserId ?? ""}
            onValueChange={(ownerUserId) =>
              onChange({
                ...state,
                filters: { ...state.filters, ownerUserId: ownerUserId || undefined },
              })
            }
          >
            <CrmSelectItem value="">{t("crm.table.all")}</CrmSelectItem>
            {state.filters.ownerUserId &&
              !members.some(({ userId }) => userId === state.filters.ownerUserId) && (
                <CrmSelectItem value={state.filters.ownerUserId}>
                  {t("crm.board.ownerUnavailable")}
                </CrmSelectItem>
              )}
            {members.flatMap(({ userId, name }) =>
              name
                ? [
                    <CrmSelectItem key={userId} value={userId}>
                      {name}
                    </CrmSelectItem>,
                  ]
                : []
            )}
          </CrmSelect>
        </div>
        {!board && (
          <div className="min-w-0 space-y-1 lg:min-w-40">
            <Label className="block" htmlFor="deal-sort">
              {t("crm.table.sort")}
            </Label>
            <CrmSelect
              id="deal-sort"
              className="w-full"
              value={state.sortBy}
              onValueChange={(selectedValue) =>
                onChange({ ...state, sortBy: DealSortFieldSchema.parse(selectedValue) })
              }
            >
              {DealSortFieldSchema.options.map((field) => (
                <CrmSelectItem key={field} value={field}>
                  {t(`crm.table.fields.${field}`)}
                </CrmSelectItem>
              ))}
            </CrmSelect>
          </div>
        )}
        {!board && (
          <Button
            variant="outline"
            onClick={() =>
              onChange({ ...state, sortDirection: state.sortDirection === "asc" ? "desc" : "asc" })
            }
          >
            {t(`crm.table.${state.sortDirection}`)}
          </Button>
        )}
        {(selectedId || Object.values(state.filters).some(Boolean)) && (
          <Button
            variant="outline"
            type="button"
            onClick={() => onChange({ ...state, filters: {} }, "")}
          >
            {t("crm.board.clearFilters")}
          </Button>
        )}
      </div>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="outline">{t("crm.table.customize")}</Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-4">
          {!board && (
            <details>
              <summary className="cursor-pointer text-sm font-medium py-2">
                {t("crm.table.columns")}
              </summary>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {DealTableColumnSchema.options.map((field) => (
                  <label key={field} className="flex items-center gap-2 min-h-11 text-sm">
                    <Checkbox
                      disabled={field === "title"}
                      checked={state.columns.includes(field)}
                      onCheckedChange={(selectedValue) =>
                        onChange({
                          ...state,
                          columns:
                            selectedValue === true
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
          )}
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
                <Checkbox
                  checked={shared}
                  onCheckedChange={(selectedValue) => setShared(selectedValue === true)}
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
              <ConfirmDeleteDialog
                title={t("crm.table.deleteView")}
                description={t("crm.table.deleteConfirm")}
                confirmLabel={t("common.delete")}
                cancelLabel={t("common.cancel")}
                isLoading={mutation.isPending}
                onConfirm={() => mutate("delete")}
                trigger={
                  <Button type="button" variant="ghost" disabled={mutation.isPending}>
                    {t("crm.table.deleteView")}
                  </Button>
                }
              />
            )}
          </form>
        </CollapsibleContent>
      </Collapsible>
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
        <p
          role="alert"
          className="rounded border border-destructive/70 bg-destructive/10 p-3 text-sm text-foreground"
        >
          {normalizeError(mutation.error).detail}
        </p>
      )}
    </section>
  );
}
