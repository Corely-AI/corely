import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import type { FC, ReactNode } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import type { DealBoardTotals, DealDto, PipelineStage } from "@corely/contracts";
import { DealKanbanCard } from "./deal-kanban-card";
import type { useDealBoardSignals } from "../hooks/use-deal-board-signals";
import type { DealBoardOutcome } from "./deal-board-outcome-dialog";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@corely/ui";
import { formatMoney } from "@corely/web-shared/shared/lib/formatters";
import type { DealBoardCardField } from "../hooks/use-deal-board-appearance";

interface StageColumnProps {
  stage: PipelineStage;
  deals: DealDto[];
  cardContext: ReturnType<typeof useDealBoardSignals>;
  fields?: readonly DealBoardCardField[];
  canManage: boolean;
  newDealPath: string;
  showTotals: boolean;
  totals?: DealBoardTotals["stages"][number];
  renderActions?: (deal: DealDto) => ReactNode;
  onOutcome: (deal: DealDto, outcome: DealBoardOutcome) => void;
}

function CardSkeleton() {
  return (
    <div className="bg-card rounded-lg border border-border p-3 animate-pulse motion-reduce:animate-none space-y-2">
      <div className="h-3 bg-muted rounded w-3/4" />
      <div className="h-3 bg-muted rounded w-1/2" />
      <div className="h-3 bg-muted rounded w-1/3" />
    </div>
  );
}

export function StageColumnSkeleton() {
  return (
    <div className="flex flex-col gap-3 min-w-[260px] max-w-[300px] shrink-0">
      <div className="h-8 bg-muted rounded animate-pulse motion-reduce:animate-none" />
      <div className="space-y-2">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    </div>
  );
}

export function DealBoardCurrencyTotals({
  currencies,
}: {
  currencies?: DealBoardTotals["stages"][number]["currencies"];
}) {
  const { t, i18n } = useTranslation();
  return currencies?.map(({ currency, amountCents, weightedAmountCents }) => (
    <div key={currency} className="space-y-1 px-3 text-xs text-muted-foreground">
      <div>{formatMoney(amountCents, i18n.language, currency)}</div>
      <div>
        {t("crm.board.weighted", {
          amount: formatMoney(weightedAmountCents, i18n.language, currency),
        })}
      </div>
    </div>
  ));
}

// Stage colour theming
const stageColors: Record<string, { header: string; badge: string }> = {
  lead: {
    header: "bg-accent/10 border-border",
    badge: "bg-accent/15 text-foreground",
  },
  qualified: {
    header: "bg-primary/5 border-border",
    badge: "bg-muted text-foreground",
  },
  proposal: {
    header: "bg-warning/10 border-border",
    badge: "bg-warning/15 text-foreground",
  },
  negotiation: {
    header: "bg-primary/10 border-border",
    badge: "bg-primary/15 text-foreground",
  },
  won: {
    header: "bg-success/10 border-border",
    badge: "bg-success/15 text-foreground",
  },
  lost: {
    header: "bg-muted/50 border-border",
    badge: "bg-muted text-muted-foreground",
  },
};

function getStageColor(stageId: string) {
  return (
    stageColors[stageId] ?? {
      header: "bg-muted/50 border-border",
      badge: "bg-muted text-muted-foreground",
    }
  );
}

export const StageColumn: FC<StageColumnProps> = ({
  stage,
  deals,
  cardContext,
  fields,
  canManage,
  newDealPath,
  showTotals,
  totals,
  renderActions,
  onOutcome,
}) => {
  const uiCopy = useUiCopy("ui.crm-stage-column");
  const navigate = useNavigate();
  const { t } = useTranslation();
  const canDrop = canManage && !stage.isClosedStage;
  const acceptsOutcome = canManage && (stage.id === "won" || stage.id === "lost");
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    disabled: !canDrop && !acceptsOutcome,
  });
  const colors = getStageColor(stage.id);

  const dealIds = deals.map((d) => d.id);

  return (
    <div className="flex flex-col gap-2 min-w-[260px] max-w-[300px] shrink-0 h-full">
      {/* Column header */}
      <div
        className={`flex items-center justify-between px-3 py-2 rounded-lg border ${colors.header} sticky top-0 z-10`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {stage.color && (
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: stage.color }}
            />
          )}
          <span className="font-semibold text-sm text-foreground truncate">{stage.name}</span>
          {showTotals && (
            <span
              className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${colors.badge}`}
              data-testid={`crm-board-stage-count-${stage.id}`}
            >
              {totals?.count ?? 0}
            </span>
          )}
        </div>
      </div>

      <DealBoardCurrencyTotals currencies={totals?.currencies} />
      {/* Droppable column body */}
      <div
        ref={setNodeRef}
        className={`flex-1 flex flex-col gap-2 rounded-xl p-2 min-h-[120px] transition-colors duration-150
          ${isOver ? "bg-primary/5 ring-2 ring-primary/20" : "bg-muted/20"}
        `}
        data-testid={`crm-board-column-${stage.id}`}
      >
        <SortableContext items={dealIds} strategy={verticalListSortingStrategy}>
          {deals.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-muted-foreground text-xs gap-2">
              {canDrop && <span>{uiCopy("drop-deals-here")}</span>}
            </div>
          ) : (
            deals.map((deal) => (
              <DealKanbanCard
                key={deal.id}
                deal={deal}
                cardContext={cardContext}
                fields={fields}
                actions={deal.status === "OPEN" ? renderActions?.(deal) : undefined}
                canMove={canManage && deal.status === "OPEN"}
                onOutcome={canDrop && deal.status === "OPEN" ? onOutcome : undefined}
              />
            ))
          )}
        </SortableContext>

        {/* Add deal CTA */}
        {canDrop && (
          <Button
            variant="ghost"
            className="justify-start gap-1 text-xs text-muted-foreground mt-1 px-2 w-full"
            onClick={() =>
              navigate(
                `${newDealPath}${newDealPath.includes("?") ? "&" : "?"}stageId=${encodeURIComponent(stage.id)}`
              )
            }
            data-testid={`crm-board-add-deal-${stage.id}`}
            aria-label={t("crm.board.addDealIn", { stage: stage.name })}
          >
            <Plus className="h-3 w-3 shrink-0" />
            {uiCopy("add-deal")}
          </Button>
        )}
      </div>
    </div>
  );
};
