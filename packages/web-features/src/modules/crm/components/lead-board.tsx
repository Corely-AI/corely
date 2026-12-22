import { useId, useRef, type ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { GripVertical } from "lucide-react";
import {
  CLOSED_LEAD_STATUSES,
  LeadStatusSchema,
  type LeadDto,
  type LeadStatus,
  type UpdateLeadStatus,
} from "@corely/contracts";
import { Badge, Card, CardContent } from "@corely/ui";

export function restoreLeadActionFocus(
  leadId: string | undefined,
  action: "email" | "call" | "follow-up" | "convert" | "reply-preview"
) {
  const button = leadId
    ? document
        .getElementById("crm-lead-actions-" + leadId)
        ?.querySelector<HTMLButtonElement>(`[data-lead-action="${action}"]`)
    : undefined;
  const target = button ?? document.querySelector<HTMLElement>('[data-testid="crm-leads-header"]');
  target?.focus({ preventScroll: true });
}

export const activeLeadStatuses = ["NEW", "CONTACTED", "CONNECTED", "QUALIFIED"] as const;
const movableStatuses = LeadStatusSchema.exclude(["CONVERTED"]);
export type LeadMove = UpdateLeadStatus & { id: string };

type BoardProps = {
  leads: LeadDto[];
  showClosed: boolean;
  canMove: boolean;
  onMove: (move: LeadMove) => void;
  search: string;
  renderDetails?: (lead: LeadDto) => ReactNode;
};

function BoardCard({
  lead,
  search,
  renderDetails,
  canMove,
  onChange,
}: {
  lead: LeadDto;
  search: string;
  renderDetails?: (lead: LeadDto) => ReactNode;
  canMove: boolean;
  onChange: (status: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const title =
    lead.title ||
    lead.companyName ||
    [lead.firstName, lead.lastName].filter(Boolean).join(" ") ||
    t("ui.crm-leadcard.unnamed-lead");
  const { attributes, listeners, transform, isDragging, setNodeRef, setActivatorNodeRef } =
    useDraggable({ id: lead.id, disabled: !canMove });
  return (
    <li
      ref={setNodeRef}
      className={isDragging ? "relative z-20" : undefined}
      style={{ transform: CSS.Translate.toString(transform) }}
      data-testid={`crm-lead-board-card-${lead.id}`}
    >
      <Card data-lead-id={lead.id}>
        <CardContent className="space-y-3 p-3">
          <div className="flex items-start gap-1">
            <Link
              to={{ pathname: `/crm/leads/${lead.id}`, search }}
              className="min-w-0 flex-1 break-words py-2 text-sm font-medium hover:underline"
            >
              {title}
            </Link>
            {canMove && (
              <button
                type="button"
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                aria-label={t("ui.crm-lead-board.drag", { title })}
                className="flex size-10 shrink-0 touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <GripVertical className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {lead.companyName && lead.companyName !== title && (
            <p className="break-words text-xs text-muted-foreground">{lead.companyName}</p>
          )}
          {renderDetails?.(lead)}
          {canMove && (
            <div className="space-y-1">
              <label htmlFor={id} className="block text-xs font-medium text-muted-foreground">
                {t("ui.crm-lead-board.move")}
              </label>
              <select
                id={id}
                value={lead.status}
                onChange={(event) => onChange(event.target.value)}
                className="min-h-11 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {movableStatuses.options.map((status) => (
                  <option key={status} value={status}>
                    {t("crm.outreach.status." + status)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </CardContent>
      </Card>
    </li>
  );
}

function BoardColumn({
  status,
  leads,
  search,
  renderDetails,
  canMove,
  move,
}: {
  status: LeadStatus;
  leads: LeadDto[];
  search: string;
  renderDetails?: (lead: LeadDto) => ReactNode;
  canMove: boolean;
  move: (lead: LeadDto, value: string) => void;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const { setNodeRef, isOver } = useDroppable({
    id: status,
    disabled: !canMove || status === "CONVERTED",
  });
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={heading}
      data-testid={`crm-lead-board-column-${status}`}
      className={`min-h-36 w-64 shrink-0 rounded-lg border p-3 ${isOver ? "border-primary bg-primary/10" : "border-border bg-muted/40"}`}
    >
      <div className="flex items-center justify-between gap-2 pb-3">
        <h2 id={heading} className="text-sm font-semibold">
          {t("crm.outreach.status." + status)}
        </h2>
        <Badge variant="secondary">{leads.length}</Badge>
      </div>
      {leads.length === 0 ? (
        <p className="px-1 py-3 text-sm text-muted-foreground">{t("ui.crm-lead-board.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {leads.map((lead) => (
            <BoardCard
              key={lead.id}
              lead={lead}
              search={search}
              renderDetails={renderDetails}
              canMove={canMove && status !== "CONVERTED"}
              onChange={(value) => move(lead, value)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function LeadBoard({
  leads,
  showClosed,
  canMove,
  onMove,
  search,
  renderDetails,
}: BoardProps) {
  const { t } = useTranslation();
  const board = useRef<HTMLDivElement>(null);
  const draggedLead = useRef<LeadDto>();
  const keyboardColumn = useRef<LeadStatus>();
  const statuses = showClosed
    ? [...activeLeadStatuses, ...CLOSED_LEAD_STATUSES]
    : activeLeadStatuses;

  const columnKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
    const { collisionRect, droppableContainers, droppableRects } = context;
    if (!collisionRect || (event.code !== "ArrowLeft" && event.code !== "ArrowRight")) {
      return;
    }
    event.preventDefault();

    const available = statuses.filter(
      (status) => droppableContainers.get(status)?.disabled === false
    );
    const current = available.findIndex((status) => status === keyboardColumn.current);
    if (current < 0) {
      return;
    }

    const direction = event.code === "ArrowRight" ? 1 : -1;
    const next = available[current + direction];
    const rect = next && droppableRects.get(next);
    if (!rect) {
      return;
    }

    keyboardColumn.current = next;
    return {
      x: rect.left + (rect.width - collisionRect.width) / 2,
      y: Math.max(rect.top, Math.min(collisionRect.top, rect.bottom - collisionRect.height)),
    };
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeyboardCoordinates })
  );

  function move(lead: LeadDto | undefined, value: string) {
    if (!lead || !canMove) {
      return;
    }
    const expected = movableStatuses.safeParse(lead.status);
    const target = movableStatuses.safeParse(value);
    if (expected.success && target.success && expected.data !== target.data) {
      board.current?.focus({ preventScroll: true });
      onMove({ id: lead.id, expectedStatus: expected.data, status: target.data });
    }
  }

  function handleDragStart({ active, activatorEvent }: DragStartEvent) {
    draggedLead.current = leads.find((lead) => lead.id === active.id);
    keyboardColumn.current =
      activatorEvent.type === "keydown" ? draggedLead.current?.status : undefined;
  }

  function resetDrag() {
    draggedLead.current = undefined;
    keyboardColumn.current = undefined;
  }

  function handleDragEnd({ over }: DragEndEvent) {
    const lead = draggedLead.current;
    const target = keyboardColumn.current ?? over?.id;
    resetDrag();
    if (statuses.some((status) => status === target)) {
      move(lead, String(target));
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        if (args.pointerCoordinates) {
          return pointerWithin(args);
        }
        const target = keyboardColumn.current;
        return target && args.droppableContainers.some(({ id }) => id === target)
          ? [{ id: target }]
          : [];
      }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={resetDrag}
      accessibility={{
        restoreFocus: false,
        screenReaderInstructions: { draggable: t("ui.crm-lead-board.dragHelp") },
        announcements: {
          onDragStart: () => undefined,
          onDragOver: ({ over }) => (over ? t("crm.outreach.status." + over.id) : undefined),
          onDragEnd: () => undefined,
          onDragCancel: () => undefined,
        },
      }}
    >
      <div
        ref={board}
        role="region"
        aria-label={t("ui.crm-lead-board.label")}
        tabIndex={0}
        className="flex items-start gap-3 overflow-x-auto p-1 pb-4 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {statuses.map((status) => (
          <BoardColumn
            key={status}
            status={status}
            leads={leads.filter((lead) => lead.status === status)}
            search={search}
            renderDetails={renderDetails}
            canMove={canMove}
            move={move}
          />
        ))}
      </div>
    </DndContext>
  );
}
