import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { Fragment, useState, type FC, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { dealRoute } from "../deal-navigation";
import { useTranslation } from "react-i18next";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { getDealBoardAttention, type DealDto, type EditDealCell } from "@corely/contracts";
import { DealStatusBadge } from "./DealStatusBadge";
import { GripVertical, MoreHorizontal } from "lucide-react";
import { parseISO, startOfDay } from "date-fns";
import { formatDateTime, formatMoney } from "@corely/web-shared/shared/lib/formatters";
import type { useDealBoardSignals } from "../hooks/use-deal-board-signals";
import { isActivityToday } from "../lib/follow-up-time";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@corely/ui";
import { DealEditableCell } from "./deal-editable-cell";
import type { DealBoardOutcome } from "./deal-board-outcome-dialog";
import { dealBoardCardFields, type DealBoardCardField } from "../hooks/use-deal-board-appearance";

interface DealKanbanCardProps {
  deal: DealDto;
  isDragging?: boolean;
  canMove?: boolean;
  fields?: readonly DealBoardCardField[];
  stageLabel?: string;
  preview?: boolean;
  cardContext: ReturnType<typeof useDealBoardSignals>;
  actions?: ReactNode;
  onOutcome?: (deal: DealDto, outcome: DealBoardOutcome) => void;
}

export const DealKanbanCard: FC<DealKanbanCardProps> = (props) =>
  props.isDragging || props.preview || props.stageLabel !== undefined ? (
    <DealKanbanCardContent {...props} />
  ) : (
    <SortableDealKanbanCard {...props} />
  );

function SortableDealKanbanCard(props: DealKanbanCardProps) {
  const drag = useSortable({ id: props.deal.id, disabled: !props.canMove });
  return <DealKanbanCardContent {...props} drag={drag} />;
}

const DealKanbanCardContent: FC<
  DealKanbanCardProps & { drag?: ReturnType<typeof useSortable> }
> = ({
  drag,
  deal,
  cardContext,
  isDragging = false,
  canMove = false,
  fields = dealBoardCardFields,
  stageLabel,
  preview = false,
  actions,
  onOutcome,
}) => {
  const uiCopy = useUiCopy("ui.crm-deal-kanban-card");
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [activeEditors, setActiveEditors] = useState(() => new Set<EditDealCell["field"]>());
  function onEditingChange(field: EditDealCell["field"], isEditing: boolean) {
    setActiveEditors((current) => {
      const editors = new Set(current);
      if (isEditing) {
        editors.add(field);
      } else {
        editors.delete(field);
      }
      return editors;
    });
  }
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const returnParams = new URLSearchParams(search);
  returnParams.set("view", "board");
  const path = dealRoute(`/crm/deals/${deal.id}`, returnParams, deal.pipelineId);

  const style = {
    transform: CSS.Transform.toString(drag?.transform ?? null),
    transition: drag?.transition,
    opacity: drag?.isDragging ? 0.4 : 1,
  };

  const { signals, pending, ownerNames } = cardContext;
  const signal = signals.get(deal.id);
  const activity = signal?.activity;
  const next = activity?.next;
  const now = new Date(cardContext.now);
  const due = next ? new Date(next.dueAt) : null;
  const attention =
    activity &&
    getDealBoardAttention(
      { lastAt: activity.lastAt, nextDueAt: next?.dueAt ?? null },
      deal.createdAt,
      now.getTime()
    );
  const overdue = attention?.overdue ?? false;
  const urgency = overdue ? "overdue" : due && isActivityToday(due, now) ? "today" : "scheduled";
  const closeDate = deal.expectedCloseDate ? parseISO(deal.expectedCloseDate) : null;
  const closeDatePassed = deal.status === "OPEN" && closeDate && closeDate < startOfDay(now);
  const inactive = attention?.inactive;
  const formattedAmount =
    deal.amountCents === null
      ? t("crm.deals.noAmount")
      : formatMoney(deal.amountCents, i18n.language, deal.currency);

  const details: Record<DealBoardCardField, ReactNode> = {
    customer: signal?.customerName && (
      <div>
        <dt className="sr-only">{t("crm.board.card.customer")}</dt>
        <dd>{signal.customerName}</dd>
      </div>
    ),
    owner: (
      <div>
        <dt className="inline">{t("crm.board.card.owner")} </dt>
        <dd className="inline">
          {deal.ownerUserId
            ? (ownerNames.get(deal.ownerUserId) ?? t("crm.board.card.ownerUnavailable"))
            : t("crm.board.card.unassigned")}
        </dd>
      </div>
    ),
    amount: !editing && (
      <div>
        <dt className="sr-only">{t("crm.board.card.amount")}</dt>
        <dd>
          {formattedAmount}
          {deal.probability !== null && (
            <> · {t("crm.deals.probability", { probability: deal.probability })}</>
          )}
        </dd>
      </div>
    ),
    close: (
      <div>
        <dt className="inline">{t("crm.board.card.close")} </dt>
        <dd className="inline">
          {closeDate ? (
            <time dateTime={deal.expectedCloseDate ?? undefined}>
              {new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(closeDate)}
            </time>
          ) : (
            "—"
          )}
          {closeDatePassed && (
            <span className="block text-warning">{t("crm.board.card.closePassed")}</span>
          )}
        </dd>
      </div>
    ),
    followUp: deal.status === "OPEN" && (
      <div className="border-t border-border pt-1.5">
        <dt>{t("crm.board.card.followUp")}</dt>
        <dd>
          {next ? (
            <>
              <span className="block">{next.subject}</span>
              <span className={overdue ? "font-semibold text-warning" : "font-medium"}>
                {t(`crm.board.card.${urgency}`)}
              </span>
              {" · "}
              <time dateTime={next.dueAt}>{formatDateTime(next.dueAt, i18n.language)}</time>
            </>
          ) : pending.has(deal.id) ? (
            t("common.loading")
          ) : activity ? (
            t("crm.board.card.unscheduled")
          ) : (
            t("crm.board.card.unavailable")
          )}
          {inactive && <span className="block">{t("crm.board.card.inactive")}</span>}
        </dd>
      </div>
    ),
  };

  return (
    <div
      ref={drag?.setNodeRef}
      aria-hidden={isDragging || undefined}
      style={style}
      className={`group bg-card rounded-lg border border-border p-3 shadow-sm select-none
        ${preview ? "" : "cursor-pointer hover:shadow-md hover:border-primary/30 transition-all duration-150"}
        ${isDragging ? "shadow-xl ring-2 ring-primary/40 rotate-1" : ""}
      `}
      data-testid={
        preview
          ? undefined
          : isDragging
            ? "crm-deal-drag-overlay"
            : `crm-deal-kanban-card-${deal.id}`
      }
      onClick={isDragging || preview ? undefined : () => navigate(path)}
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
          {isDragging || preview ? (
            <p className="font-medium text-sm leading-tight break-words">{deal.title}</p>
          ) : (
            <Link
              to={path}
              onClick={(event) => event.stopPropagation()}
              className="block font-medium text-sm leading-tight break-words hover:underline"
            >
              {deal.title}
            </Link>
          )}

          {/* Status badge */}
          <DealStatusBadge status={deal.status} />
          {stageLabel && (
            <p className="text-xs text-muted-foreground">
              {t("crm.table.fields.stageId")}: {stageLabel}
            </p>
          )}

          {fields.some((field) => details[field]) && (
            <dl className="space-y-1 break-words text-xs text-muted-foreground [&_dd]:text-foreground">
              {fields.map((field) => (
                <Fragment key={field}>{details[field]}</Fragment>
              ))}
            </dl>
          )}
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
              <DropdownMenuItem
                disabled={activeEditors.size > 0}
                onSelect={() => setEditing((current) => !current)}
              >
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
      {actions && (
        <div className="mt-2 border-t pt-2" onClick={(event) => event.stopPropagation()}>
          {actions}
        </div>
      )}
      {editing && onOutcome && (
        <div
          className="mt-2 space-y-2 border-t pt-2 text-sm"
          onClick={(event) => event.stopPropagation()}
        >
          <DealEditableCell deal={deal} field="title" enabled onEditingChange={onEditingChange}>
            <span>{t("crm.table.fields.title")}</span>
          </DealEditableCell>
          <DealEditableCell
            deal={deal}
            field="amountCents"
            enabled
            onEditingChange={onEditingChange}
          >
            <span>{formattedAmount}</span>
          </DealEditableCell>
          <DealEditableCell
            deal={deal}
            field="probability"
            enabled
            onEditingChange={onEditingChange}
          >
            <span>
              {deal.probability === null
                ? t("crm.table.fields.probability")
                : t("crm.deals.probability", { probability: deal.probability })}
            </span>
          </DealEditableCell>
          <DealEditableCell
            deal={deal}
            field="expectedCloseDate"
            enabled
            onEditingChange={onEditingChange}
          >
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
