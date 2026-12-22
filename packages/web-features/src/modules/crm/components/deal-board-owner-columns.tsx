import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DealBoardOwnerTotals, DealDto, PipelineStage } from "@corely/contracts";
import { DealKanbanCard } from "./deal-kanban-card";
import { DealBoardCurrencyTotals } from "./stage-column";
import type { DealBoardOutcome } from "./deal-board-outcome-dialog";
import type { useDealBoardSignals } from "../hooks/use-deal-board-signals";
import type { DealBoardCardField } from "../hooks/use-deal-board-appearance";

export function DealBoardOwnerColumns({
  deals,
  stages,
  totals,
  cardContext,
  fields,
  renderActions,
  onOutcome,
}: {
  deals: DealDto[];
  stages: ReadonlyMap<string, PipelineStage>;
  totals?: DealBoardOwnerTotals;
  cardContext: ReturnType<typeof useDealBoardSignals>;
  fields: readonly DealBoardCardField[];
  renderActions?: (deal: DealDto) => ReactNode;
  onOutcome?: (deal: DealDto, outcome: DealBoardOutcome) => void;
}) {
  const { t } = useTranslation();
  const groups = new Map<string | null, DealDto[]>();
  for (const { ownerUserId } of totals?.owners ?? []) groups.set(ownerUserId, []);
  for (const deal of deals) {
    const owner = deal.ownerUserId ?? null;
    const current = groups.get(owner);
    if (current) current.push(deal);
    else groups.set(owner, [deal]);
  }
  const totalsByOwner = new Map(totals?.owners.map((group) => [group.ownerUserId, group]));

  return Array.from(groups, ([owner, cards]) => {
    const name =
      owner === null
        ? t("crm.board.card.unassigned")
        : (cardContext.ownerNames.get(owner) ?? t("crm.board.card.ownerUnavailable"));
    const group = totalsByOwner.get(owner);
    return (
      <section
        key={JSON.stringify(owner)}
        aria-label={name}
        className="flex h-full w-[260px] shrink-0 flex-col gap-2 sm:w-[280px]"
        data-testid="crm-board-owner-column"
      >
        <div className="sticky top-0 z-10 flex min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2">
          <h3 className="truncate text-sm font-semibold" title={name}>
            {name}
          </h3>
          {group && (
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs font-bold">
              {group.count}
            </span>
          )}
        </div>
        <DealBoardCurrencyTotals currencies={group?.currencies} />
        <div className="flex min-h-[120px] flex-1 flex-col gap-2 rounded-xl bg-muted/20 p-2">
          {cards.length === 0 && (
            <p className="px-2 py-4 text-xs text-muted-foreground">
              {t("crm.board.appearance.moreCards")}
            </p>
          )}
          {cards.map((deal) => {
            const stage = stages.get(deal.stageId);
            const isOpen = deal.status === "OPEN" && stage?.isClosedStage === false;
            return (
              <DealKanbanCard
                key={deal.id}
                deal={deal}
                cardContext={cardContext}
                fields={fields}
                stageLabel={stage?.name ?? deal.stageId}
                actions={isOpen ? renderActions?.(deal) : undefined}
                onOutcome={isOpen ? onOutcome : undefined}
              />
            );
          })}
        </div>
      </section>
    );
  });
}
