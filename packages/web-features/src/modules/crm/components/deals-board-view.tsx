import { useTranslation } from "react-i18next";
import { LoadingSkeleton } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useEffect, useState } from "react";
import {
  DndContext,
  type DragEndEvent,
  type DragStartEvent,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCorners,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import type { DealDto, DealTableFilters, PipelineStage } from "@corely/contracts";
import { StageColumn, StageColumnSkeleton } from "./stage-column";
import { DealBoardCardSettings } from "./deal-board-card-settings";
import { DealBoardOwnerColumns } from "./deal-board-owner-columns";
import { CrmSelect, CrmSelectItem } from "./crm-select";
import { dealBoardCardFields, useDealBoardAppearance } from "../hooks/use-deal-board-appearance";
import { DealKanbanCard } from "./deal-kanban-card";
import { useDealBoard } from "../hooks/use-deal-board";
import { useDealBoardSignals } from "../hooks/use-deal-board-signals";
import { useDealBoardOutreach } from "../hooks/use-deal-board-outreach";
import { DealBoardGuidance } from "./deal-board-guidance";
import { DealBoardEmail } from "./deal-board-email";
import { CrmOutreachFollowUp } from "./crm-outreach-follow-up";
import { DealBoardOutcomeDialog, type DealBoardOutcome } from "./deal-board-outcome-dialog";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { DEFAULT_DEAL_PIPELINE_ID, getDealBoardAttention } from "@corely/contracts";
import { Button } from "@corely/ui";
import { Briefcase, Plus } from "lucide-react";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { useNavigate } from "react-router-dom";

interface DealsBoardViewProps {
  stages: PipelineStage[];
  canManage: boolean;
  isPipelineActive: boolean;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
  pipelineId?: string;
  filters?: DealTableFilters;
  newDealPath?: string;
}

export function DealsBoardView({
  stages,
  canManage,
  isPipelineActive,
  isLoading = false,
  isError = false,
  onRetry,
  pipelineId = DEFAULT_DEAL_PIPELINE_ID,
  filters,
  newDealPath = "/crm/deals/new",
}: DealsBoardViewProps) {
  const { t } = useTranslation();
  const uiCopy = useUiCopy("ui.crm-deals-board-view");
  const navigate = useNavigate();
  const [activeDeal, setActiveDeal] = useState<DealDto | null>(null);
  const {
    appearance,
    save,
    saveFields,
    scope: appearanceScope,
  } = useDealBoardAppearance(pipelineId);
  const [settingsScope, setSettingsScope] = useState<string>();
  useEffect(() => {
    if (settingsScope && settingsScope !== appearanceScope) setSettingsScope(undefined);
  }, [appearanceScope, settingsScope]);
  const groupBy = appearance.groupBy;
  const board = useDealBoard(pipelineId, filters, groupBy);
  const activeTotals = groupBy === "owner" ? board.ownerTotals : board.totals;
  const cardContext = useDealBoardSignals(pipelineId, board.query.data?.pages ?? []);
  const availableFields = dealBoardCardFields.filter((field) => {
    if (field === "customer") return cardContext.canReadParties;
    if (field === "followUp") return cardContext.canReadActivities;
    return true;
  });
  const fields = appearance.fields.filter((field) => availableFields.includes(field));
  const deals = board.deals;
  const outreach = useDealBoardOutreach(pipelineId, deals, isPipelineActive);
  const action = outreach.action;
  const restoreActionFocus = () => {
    if (action) {
      const element = document.getElementById(`deal-card-${action.deal.id}-${action.kind}`);
      (element ?? document.getElementById("crm-deals-board-region"))?.focus();
    }
  };
  const [outcomeIntent, setOutcomeIntent] = useState<{
    deal: DealDto;
    outcome: DealBoardOutcome;
    scope: string;
  } | null>(null);
  const { key, permissions, read } = useCrmSearchScope();
  const grants = permissions.data?.permissions;
  const guidanceScope = JSON.stringify(
    key(
      "deal-board-guidance",
      pipelineId,
      read,
      hasPermission(grants, "crm.activities.read"),
      hasPermission(grants, "party.customers.read"),
      hasPermission(grants, "crm.activities.manage")
    )
  );
  const [guidanceIntent, setGuidanceIntent] = useState<{ id: string; scope: string }>();
  useEffect(() => {
    if (guidanceIntent && guidanceIntent.scope !== guidanceScope) setGuidanceIntent(undefined);
  }, [guidanceIntent, guidanceScope]);
  const guidanceDeal =
    read && guidanceIntent?.scope === guidanceScope
      ? deals.find(({ id }) => id === guidanceIntent.id)
      : undefined;

  const scope = JSON.stringify(key("deal-board-outcome", pipelineId));
  const closure = outcomeIntent?.scope === scope ? outcomeIntent : null;
  useEffect(() => {
    if (outcomeIntent && outcomeIntent.scope !== scope) {
      setOutcomeIntent(null);
    }
  }, [outcomeIntent, scope]);
  const closureDeal = closure && deals.find(({ id }) => id === closure.deal.id);
  const { mutate: updateStage } = board.move;

  function chooseOutcome(deal: DealDto, outcome: DealBoardOutcome) {
    setOutcomeIntent({ deal, outcome, scope });
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const visibleStages = stages.filter(
    (stage) => !stage.isRetired || deals.some((deal) => deal.stageId === stage.id)
  );
  const boardStages = new Map(
    visibleStages.map((stage) => [
      stage.id,
      stage.isRetired ? { ...stage, isClosedStage: true } : stage,
    ])
  );
  for (const { stageId } of deals) {
    if (!boardStages.has(stageId)) {
      boardStages.set(stageId, {
        id: stageId,
        name: stageId,
        orderIndex: boardStages.size,
        isClosedStage: true,
      });
    }
  }

  // Group deals by stageId
  const dealsByStage = [...boardStages.values()].reduce<Record<string, DealDto[]>>((acc, stage) => {
    acc[stage.id] = deals.filter((d) => d.stageId === stage.id);
    return acc;
  }, {});

  const renderCardActions = (deal: DealDto) => {
    const activity = cardContext.signals.get(deal.id)?.activity;
    const attention =
      activity &&
      getDealBoardAttention(
        { lastAt: activity.lastAt, nextDueAt: activity.next?.dueAt ?? null },
        deal.createdAt,
        cardContext.now
      );
    const eligible = deal.status === "OPEN" && (attention?.overdue || attention?.inactive);
    if (!eligible && !outreach.canLog) return null;
    return (
      <div className="flex flex-wrap gap-1">
        {eligible && (
          <Button
            size="sm"
            type="button"
            variant="outline"
            id={"deal-card-guidance-" + deal.id}
            onClick={() => setGuidanceIntent({ id: deal.id, scope: guidanceScope })}
          >
            {t("crm.board.guidance.open")}
          </Button>
        )}
        {outreach.canLog && (
          <>
            {outreach.canEmail && (
              <Button
                size="sm"
                type="button"
                variant="outline"
                id={`deal-card-${deal.id}-email`}
                onClick={() => outreach.open(deal, "email")}
              >
                {t("crm.board.email")}
              </Button>
            )}
            <Button
              size="sm"
              type="button"
              variant="outline"
              id={`deal-card-${deal.id}-call`}
              onClick={() => outreach.open(deal, "call")}
            >
              {t("ui.crm-lead-board.logCall")}
            </Button>
            <Button
              size="sm"
              type="button"
              variant="outline"
              id={`deal-card-${deal.id}-schedule`}
              onClick={() => outreach.open(deal, "schedule")}
            >
              {t("crm.board.scheduleActivity")}
            </Button>
          </>
        )}
      </div>
    );
  };

  function handleDragStart({ active }: DragStartEvent) {
    const deal = deals.find((d) => d.id === active.id);
    setActiveDeal(deal ?? null);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveDeal(null);

    if (
      groupBy === "owner" ||
      !canManage ||
      closure ||
      board.move.isPending ||
      !over ||
      active.id === over.id
    ) {
      return;
    }

    const draggedDeal = deals.find((d) => d.id === active.id);
    if (draggedDeal?.status !== "OPEN") {
      return;
    }

    // `over.id` can be a stage id (droppable) or another deal id (sortable).
    // Resolve the target stage id.
    let targetStageId: string;

    const isOverStage = stages.some((s) => s.id === over.id);
    if (isOverStage) {
      targetStageId = String(over.id);
    } else {
      // over is a deal id – find which stage that deal belongs to
      const overDeal = deals.find((d) => d.id === over.id);
      if (!overDeal) {
        return;
      }
      targetStageId = overDeal.stageId;
    }

    if (targetStageId === "won" || targetStageId === "lost") {
      if (boardStages.get(draggedDeal.stageId)?.isClosedStage === false) {
        chooseOutcome(draggedDeal, targetStageId);
      }
      return;
    }
    if (boardStages.get(targetStageId)?.isClosedStage !== false) {
      return;
    }
    if (board.isFiltered && draggedDeal.stageId === targetStageId) {
      return;
    }

    const stageDeals = dealsByStage[targetStageId] ?? [];
    const movingDown =
      !isOverStage &&
      draggedDeal.stageId === targetStageId &&
      stageDeals.findIndex((deal) => deal.id === draggedDeal.id) <
        stageDeals.findIndex((deal) => deal.id === over.id);

    updateStage({
      dealId: draggedDeal.id,
      stageId: targetStageId,
      expectedVersion: draggedDeal.version ?? 0,
      beforeDealId: board.isFiltered || isOverStage || movingDown ? null : String(over.id),
      ...(movingDown && !board.isFiltered ? { afterDealId: String(over.id) } : {}),
      idempotencyKey: crypto.randomUUID(),
    });
  }

  // ── Loading state ──────────────────────────────────────────────────────────
  if (isLoading || board.query.isPending) {
    return (
      <LoadingSkeleton label={t("common.loading")}>
        <div className="flex gap-4 overflow-x-auto pb-4 px-1">
          {Array.from({ length: 5 }).map((_, i) => (
            <StageColumnSkeleton key={i} />
          ))}
        </div>
      </LoadingSkeleton>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (isError || (board.query.isError && !board.query.data)) {
    return (
      <div
        className="flex flex-col items-center justify-center py-16 gap-4 text-muted-foreground"
        data-testid="crm-board-error"
      >
        <p className="text-sm">{uiCopy("failed-to-load-deals")}</p>
        {onRetry && (
          <button
            onClick={() => {
              onRetry?.();
              void board.query.refetch();
              void activeTotals.refetch();
            }}
            className="text-sm text-primary hover:underline"
            data-testid="crm-board-retry"
          >
            {uiCopy("try-again")}
          </button>
        )}
      </div>
    );
  }

  const renderActions = isPipelineActive ? renderCardActions : undefined;
  const appearanceControls = (
    <div className="flex flex-wrap items-center gap-2">
      <CrmSelect
        value={groupBy}
        className="w-auto"
        aria-label={t("crm.board.appearance.groupBy")}
        disabled={!appearanceScope}
        onValueChange={(value) => {
          if (value === "stage" || value === "owner") {
            setActiveDeal(null);
            save({ ...appearance, groupBy: value });
          }
        }}
      >
        <CrmSelectItem value="stage">{t("crm.board.appearance.stage")}</CrmSelectItem>
        <CrmSelectItem value="owner">{t("crm.board.appearance.owner")}</CrmSelectItem>
      </CrmSelect>
      <Button
        type="button"
        variant="outline"
        id="crm-deal-card-settings"
        disabled={!appearanceScope}
        onClick={() => setSettingsScope(appearanceScope)}
      >
        {t("crm.board.appearance.customize")}
      </Button>
      {appearanceScope && appearanceScope === settingsScope && (
        <DealBoardCardSettings
          available={availableFields}
          fields={appearance.fields}
          deal={deals[0]}
          cardContext={cardContext}
          onClose={() => setSettingsScope(undefined)}
          onSave={(next) => {
            saveFields(next, availableFields);
            setSettingsScope(undefined);
          }}
        />
      )}
    </div>
  );

  // ── Empty state ────────────────────────────────────────────────────────────
  if (deals.length === 0 && !board.isFiltered) {
    return (
      <>
        {appearanceControls}
        <div
          className="flex flex-col items-center justify-center py-20 gap-4 text-muted-foreground"
          data-testid="crm-board-empty"
        >
          <Briefcase className="h-12 w-12 opacity-20" />
          <div className="text-center space-y-1">
            <p className="font-medium text-foreground">{uiCopy("no-deals-yet")}</p>
            <p className="text-sm">{uiCopy("create-your-first-deal")}</p>
          </div>
          {canManage && (
            <button
              onClick={() => navigate(newDealPath)}
              className="flex items-center gap-1.5 text-sm bg-primary text-primary-foreground px-4 py-2 rounded-lg hover:bg-primary/90 transition-colors"
              data-testid="crm-board-add-deal-cta"
            >
              <Plus className="h-4 w-4" />
              {uiCopy("add-deal")}
            </button>
          )}
        </div>
      </>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragCancel={() => setActiveDeal(null)}
      onDragEnd={handleDragEnd}
    >
      {appearanceControls}
      {groupBy === "owner" && (
        <p className="text-sm text-muted-foreground">{t("crm.board.appearance.ownerReadOnly")}</p>
      )}
      {board.isFiltered && (
        <p role="status" className="text-sm text-muted-foreground">
          {deals.length === 0
            ? t("crm.board.noMatches")
            : canManage && groupBy === "stage"
              ? t("crm.board.filteredMove")
              : t("crm.board.filtered")}
        </p>
      )}
      <div
        className="flex gap-4 overflow-x-auto pb-4 px-1 h-[calc(100vh-200px)] items-start"
        data-testid="crm-deals-board"
        id="crm-deals-board-region"
        role="region"
        aria-label={t("ui.crm-dealspage.board-view")}
        tabIndex={-1}
      >
        {groupBy === "owner" ? (
          <DealBoardOwnerColumns
            deals={deals}
            stages={boardStages}
            totals={board.ownerTotals.isSuccess ? board.ownerTotals.data : undefined}
            cardContext={cardContext}
            fields={fields}
            renderActions={renderActions}
            onOutcome={canManage && !board.move.isPending ? chooseOutcome : undefined}
          />
        ) : (
          [...boardStages.values()].map((stage) => (
            <StageColumn
              key={stage.id}
              stage={stage}
              deals={dealsByStage[stage.id] ?? []}
              cardContext={cardContext}
              fields={fields}
              renderActions={stage.isClosedStage ? undefined : renderActions}
              canManage={canManage && !board.move.isPending}
              onOutcome={chooseOutcome}
              newDealPath={newDealPath}
              showTotals={board.totals.isSuccess}
              totals={
                board.totals.isSuccess
                  ? board.totals.data.stages.find((item) => item.stageId === stage.id)
                  : undefined
              }
            />
          ))
        )}
      </div>

      {activeTotals.isError && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
        >
          <span>{t("crm.board.totalsUnavailable")}</span>
          <Button variant="outline" onClick={() => void activeTotals.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      )}
      {board.query.isFetchNextPageError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-muted-foreground">
            {uiCopy("failed-to-load-deals")}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={board.query.isFetching}
            onClick={() => void board.query.refetch()}
          >
            {uiCopy("try-again")}
          </Button>
        </div>
      )}
      {board.query.hasNextPage && !board.query.isFetchNextPageError && (
        <Button
          variant="outline"
          disabled={board.query.isFetchingNextPage}
          onClick={() => void board.query.fetchNextPage()}
        >
          {board.query.isFetchingNextPage ? t("common.loading") : t("common.loadMore")}
        </Button>
      )}

      {/* Drag overlay: floating ghost card */}
      <DragOverlay>
        {activeDeal ? (
          <DealKanbanCard deal={activeDeal} cardContext={cardContext} fields={fields} isDragging />
        ) : null}
      </DragOverlay>
      {action?.kind === "email" && (
        <DealBoardEmail
          deal={action.deal}
          onClose={outreach.close}
          restoreFocus={restoreActionFocus}
        />
      )}
      {action && action.kind !== "email" && (
        <CrmOutreachFollowUp
          call={action.kind === "call"}
          target={{ type: "deal", id: action.deal.id }}
          actionLabel={action.kind === "schedule" ? t("crm.board.scheduleActivity") : undefined}
          onClose={outreach.close}
          requestKeys={outreach.requestKeys}
          requestScope={outreach.scope}
          restoreFocus={restoreActionFocus}
        />
      )}
      {guidanceDeal && (
        <DealBoardGuidance
          key={guidanceScope + guidanceDeal.id}
          deal={guidanceDeal}
          pipelineId={pipelineId}
          close={() => setGuidanceIntent(undefined)}
          schedule={
            outreach.canLog && guidanceDeal.status === "OPEN"
              ? () => {
                  setGuidanceIntent(undefined);
                  outreach.open(guidanceDeal, "schedule");
                }
              : undefined
          }
          restoreFocus={() =>
            (
              document.getElementById("deal-card-guidance-" + guidanceDeal.id) ??
              document.getElementById("crm-deals-board-region")
            )?.focus()
          }
        />
      )}
      {closure && (
        <DealBoardOutcomeDialog
          key={`${closure.deal.id}-${closure.outcome}`}
          deal={closure.deal}
          outcome={closure.outcome}
          canConfirm={
            canManage &&
            closureDeal?.status === "OPEN" &&
            closureDeal.version === closure.deal.version
          }
          onClose={() => setOutcomeIntent(null)}
        />
      )}
    </DndContext>
  );
}
