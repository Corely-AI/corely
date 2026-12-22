import { CrmSelect, CrmSelectItem } from "../components/crm-select";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useState } from "react";
import { DEFAULT_DEAL_PIPELINE_ID, type DealPipeline } from "@corely/contracts";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Briefcase, KanbanSquare, LayoutList, Plus, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { EmptyState } from "@corely/web-shared/shared/components/EmptyState";
import { DealsTable } from "../components/deals-table";
import { DealTableToolbar } from "../components/deal-table-toolbar";
import { useDealTableState } from "../hooks/use-deal-table-state";
import { DealsBoardView } from "../components/deals-board-view";
import { useDealsList } from "../hooks/use-deals-list";
import { useDealPipelines } from "../hooks/use-deal-pipeline";
import { DealPipelineDialog } from "../components/deal-pipeline-dialog";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useDealViewPreference, type DealView } from "../hooks/use-deal-view-preference";
import { dealRoute } from "../deal-navigation";

export default function DealsPage() {
  const uiCopy = useUiCopy("ui.crm-dealspage");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<{
    pipeline?: DealPipeline;
    trigger: HTMLButtonElement;
  } | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: access } = useEffectivePermissions();
  const pipelines = useDealPipelines();
  const requestedPipeline = searchParams.get("pipeline") ?? DEFAULT_DEAL_PIPELINE_ID;
  const pipeline =
    pipelines.data?.find(({ id }) => id === requestedPipeline) ??
    pipelines.data?.find(({ id }) => id === DEFAULT_DEAL_PIPELINE_ID);
  const pipelineId = pipeline?.id ?? requestedPipeline;
  const isPipelineActive = !!pipeline && !pipeline.isArchived;
  const canManage = isPipelineActive && hasPermission(access?.permissions, "crm.deals.manage");
  const canConfigure = hasPermission(access?.permissions, "crm.pipelines.manage");

  const { view, rememberView } = useDealViewPreference(searchParams);

  function setView(next: DealView) {
    if (next === view) {
      rememberView(next);
      return;
    }
    const updated = new URLSearchParams(searchParams);
    if (updated.get("view") !== view) {
      // Preserve the current entry before changing the preference used by implicit URLs.
      updated.set("view", view);
      setSearchParams(updated, { replace: true });
    }
    rememberView(next);
    updated.set("view", next);
    setSearchParams(updated);
  }

  function selectPipeline(id: string) {
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        if (id === DEFAULT_DEAL_PIPELINE_ID) {
          updated.delete("pipeline");
        } else {
          updated.set("pipeline", id);
        }
        updated.delete("cursor");
        updated.delete("stage");
        updated.delete("savedView");
        updated.set("view", view);
        return updated;
      },
      { replace: true }
    );
  }

  const table = useDealTableState(pipelineId, view);
  const listParams =
    view === "list"
      ? {
          pageSize: 25,
          pipelineId,
          ...table.state.filters,
          sortBy: table.state.sortBy,
          sortDirection: table.state.sortDirection,
          cursor: table.cursor,
        }
      : { pageSize: 100, pipelineId };
  const {
    data: dealsData,
    isLoading,
    isError,
    refetch,
  } = useDealsList(listParams, view === "list");
  const deals = dealsData?.deals ?? [];
  const stages = (pipeline?.stages ?? []).map((stage) =>
    pipeline?.usesDefaultStages && stage.id === "lead"
      ? { ...stage, name: t("crm.deals.stages.discovery") }
      : stage
  );
  const returnParams = new URLSearchParams(searchParams);
  returnParams.set("view", view);
  const newDealPath = dealRoute("/crm/deals/new", returnParams, pipelineId);

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in" data-testid="crm-deals-page">
      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="text-h1 text-foreground" data-testid="crm-deals-header">
          {t("crm.deals.title")}
        </h1>

        <div className="flex items-center gap-3 flex-wrap">
          {/* View toggle */}
          <div
            className="flex items-center gap-1 p-1 bg-muted rounded-lg border border-border"
            role="group"
            aria-label={uiCopy("view-mode")}
          >
            <button
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
              data-testid="crm-deals-view-list"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-sm font-medium transition-all ${
                view === "list"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title={uiCopy("list-view")}
            >
              <LayoutList className="h-4 w-4" />
              {uiCopy("list")}
            </button>
            <button
              onClick={() => setView("board")}
              aria-pressed={view === "board"}
              data-testid="crm-deals-view-board"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-sm font-medium transition-all ${
                view === "board"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title={uiCopy("board-view")}
            >
              <KanbanSquare className="h-4 w-4" />
              {uiCopy("board")}
            </button>
          </div>

          {/* New deal button */}
          {canManage && (
            <Button
              variant="accent"
              onClick={() => navigate(newDealPath)}
              data-testid="crm-deals-create"
            >
              <Plus className="h-4 w-4" />
              {t("crm.deals.new")}
            </Button>
          )}
        </div>
      </div>

      {/* ── Content ──────────────────────────────────────────────────────── */}
      {pipelines.isError ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-muted-foreground">
            {t("crm.pipelineManagement.loadFailed")}
          </p>
          <Button size="sm" variant="outline" onClick={() => void pipelines.refetch()}>
            {uiCopy("try-again")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 max-w-full space-y-1">
            <label htmlFor="crm-pipeline" className="block text-sm font-medium">
              {t("crm.pipelineManagement.pipeline")}
            </label>
            <CrmSelect
              id="crm-pipeline"
              value={pipeline?.id ?? ""}
              onValueChange={(selectedValue) => selectPipeline(selectedValue)}
              disabled={pipelines.isPending}
              className="w-full"
            >
              {!pipeline && <CrmSelectItem value="">{t("common.loading")}</CrmSelectItem>}
              {pipelines.data?.map((item) => (
                <CrmSelectItem key={item.id} value={item.id}>
                  {item.isArchived
                    ? t("crm.pipelineManagement.archivedOption", { name: item.name })
                    : item.name}
                </CrmSelectItem>
              ))}
            </CrmSelect>
          </div>
          {canConfigure && (
            <>
              <Button
                variant="outline"
                disabled={!pipeline}
                onClick={(event) =>
                  pipeline && setDialog({ pipeline, trigger: event.currentTarget })
                }
              >
                <Settings2 className="h-4 w-4" />
                {t("crm.pipelineManagement.manage")}
              </Button>
              <Button
                variant="outline"
                onClick={(event) => setDialog({ trigger: event.currentTarget })}
              >
                <Plus className="h-4 w-4" />
                {t("crm.pipelineManagement.create")}
              </Button>
            </>
          )}
        </div>
      )}

      <DealTableToolbar
        state={table.state}
        onChange={table.update}
        selectedId={table.savedViewId}
        stages={stages}
        board={view === "board"}
      />
      {view === "board" ? (
        <DealsBoardView
          stages={stages}
          canManage={canManage}
          isPipelineActive={isPipelineActive}
          isLoading={pipelines.isPending}
          isError={pipelines.isError}
          onRetry={() => void pipelines.refetch()}
          pipelineId={pipelineId}
          filters={table.state.filters}
          newDealPath={newDealPath}
        />
      ) : isError ? (
        <Card data-testid="crm-deals-error">
          <CardContent className="p-6 text-center space-y-3">
            <p className="text-muted-foreground text-sm">{uiCopy("failed-to-load-deals")}</p>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {uiCopy("try-again")}
            </Button>
            {table.cursor && (
              <Button variant="outline" onClick={() => table.page()}>
                {t("crm.table.firstPage")}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : !isLoading && deals.length === 0 ? (
        <Card data-testid="crm-deals-empty">
          <CardContent className="p-0">
            <EmptyState
              icon={Briefcase}
              title={t("crm.deals.emptyTitle")}
              description={t("crm.deals.emptyDescription")}
            />
          </CardContent>
        </Card>
      ) : (
        <DealsTable
          key={JSON.stringify(listParams)}
          deals={deals}
          isLoading={isLoading}
          columns={table.state.columns}
          stages={stages}
          canManage={canManage}
          cursor={table.cursor}
          nextCursor={dealsData?.nextCursor}
          onPage={table.page}
          detailSearch={returnParams}
        />
      )}
      {dialog && (
        <DealPipelineDialog
          pipeline={dialog.pipeline}
          trigger={dialog.trigger}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            selectPipeline(saved.id);
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}
