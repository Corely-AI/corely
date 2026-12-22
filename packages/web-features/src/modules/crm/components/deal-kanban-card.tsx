import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useState, type FC } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { DealDto } from "@corely/contracts";
import { DealStatusBadge } from "./DealStatusBadge";
import { Calendar, DollarSign, GripVertical, MoreHorizontal } from "lucide-react";
import { formatDistanceToNow, parseISO } from "date-fns";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@corely/ui";
import { DealEditableCell } from "./deal-editable-cell";
import type { DealBoardOutcome } from "./deal-board-outcome-dialog";

interface DealKanbanCardProps {
  deal: DealDto;
  isDragging?: boolean;
  canMove?: boolean;
  onOutcome?: (deal: DealDto, outcome: DealBoardOutcome) => void;
}

export const DealKanbanCard: FC<DealKanbanCardProps> = (props) =>
  props.isDragging ? <DealKanbanCardContent {...props} /> : <SortableDealKanbanCard {...props} />;

function SortableDealKanbanCard(props: DealKanbanCardProps) {
  const drag = useSortable({ id: props.deal.id, disabled: !props.canMove });
  return <DealKanbanCardContent {...props} drag={drag} />;
}

const DealKanbanCardContent: FC<
  DealKanbanCardProps & { drag?: ReturnType<typeof useSortable> }
> = ({ drag, deal, isDragging = false, canMove = false, onOutcome }) => {
  const uiCopy = useUiCopy("ui.crm-deal-kanban-card");
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();

  const style = {
    transform: CSS.Transform.toString(drag?.transform ?? null),
    transition: drag?.transition,
    opacity: drag?.isDragging ? 0.4 : 1,
  };

  const formattedAmount =
    deal.amountCents !== null
      ? new Intl.NumberFormat(i18n.language, {
          style: "currency",
          currency: deal.currency,
        }).format(deal.amountCents / 100)
      : null;

  const updatedAgo = formatDistanceToNow(new Date(deal.updatedAt), { addSuffix: true });

  return (
    <div
      ref={drag?.setNodeRef}
      aria-hidden={isDragging || undefined}
      style={style}
      className={`group bg-card rounded-lg border border-border p-3 shadow-sm cursor-pointer select-none
        hover:shadow-md hover:border-primary/30 transition-all duration-150
        ${isDragging ? "shadow-xl ring-2 ring-primary/40 rotate-1" : ""}
      `}
      data-testid={isDragging ? "crm-deal-drag-overlay" : `crm-deal-kanban-card-${deal.id}`}
      onClick={isDragging ? undefined : () => navigate(`/crm/deals/${deal.id}`)}
    >
      {/* Drag handle row */}
      <div className="flex items-start gap-2">
        {canMove && (
          <button
            {...drag?.attributes}
            {...drag?.listeners}
            className="mt-0.5 shrink-0 text-muted-foreground/40 hover:text-muted-foreground cursor-grab active:cursor-grabbing opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
            aria-label={uiCopy("drag-deal")}
            disabled={isDragging}
            tabIndex={isDragging ? -1 : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}
        <div className="flex-1 min-w-0 space-y-1.5">
          {/* Title */}
          <p className="font-medium text-sm text-foreground leading-tight line-clamp-2">
            {deal.title}
          </p>

          {/* Status badge */}
          <DealStatusBadge status={deal.status} />

          {/* Amount */}
          {formattedAmount && !editing && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <DollarSign className="h-3 w-3 shrink-0" />
              <span className="font-medium text-foreground">{formattedAmount}</span>
            </div>
          )}

          {/* Updated at */}
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Calendar className="h-3 w-3 shrink-0" />
            <span>{updatedAgo}</span>
          </div>
        </div>
        {onOutcome && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                id={`deal-board-actions-${deal.id}`}
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t("common.actions")}
                onClick={(event) => event.stopPropagation()}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
              <DropdownMenuItem onSelect={() => setEditing((current) => !current)}>
                {t(editing ? "common.done" : "crm.deals.edit")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOutcome(deal, "won")}>
                {t("crm.deals.markWon")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onOutcome(deal, "lost")}>
                {t("crm.deals.markLost")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {editing && onOutcome && (
        <div
          className="mt-2 space-y-2 border-t pt-2 text-sm"
          onClick={(event) => event.stopPropagation()}
        >
          <DealEditableCell deal={deal} field="title" enabled>
            <span>{t("crm.table.fields.title")}</span>
          </DealEditableCell>
          <DealEditableCell deal={deal} field="amountCents" enabled>
            <span>{formattedAmount ?? t("crm.deals.noAmount")}</span>
          </DealEditableCell>
          <DealEditableCell deal={deal} field="probability" enabled>
            <span>
              {deal.probability === null
                ? t("crm.table.fields.probability")
                : t("crm.deals.probability", { probability: deal.probability })}
            </span>
          </DealEditableCell>
          <DealEditableCell deal={deal} field="expectedCloseDate" enabled>
            <span>
              {deal.expectedCloseDate
                ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
                    parseISO(deal.expectedCloseDate)
                  )
                : t("crm.table.fields.expectedCloseDate")}
            </span>
          </DealEditableCell>
        </div>
      )}
    </div>
  );
};
