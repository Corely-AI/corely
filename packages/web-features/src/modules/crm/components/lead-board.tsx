import { useId, useRef } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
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
  LeadStatusSchema,
  type LeadDto,
  type LeadStatus,
  type UpdateLeadStatus,
} from "@corely/contracts";
import { Badge, Card, CardContent } from "@corely/ui";

export const activeLeadStatuses = ["NEW", "CONTACTED", "CONNECTED", "QUALIFIED"] as const;
const closedLeadStatuses = ["DISQUALIFIED", "CONVERTED"] as const;
const movableStatuses = LeadStatusSchema.exclude(["CONVERTED"]);
export type LeadMove = UpdateLeadStatus & { id: string };

const columnKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const { collisionRect, droppableContainers, droppableRects } = context;
  if (!collisionRect || (event.code !== "ArrowLeft" && event.code !== "ArrowRight")) {
    return;
  }
  event.preventDefault();
  const direction = event.code === "ArrowRight" ? 1 : -1;
  const center = collisionRect.left + collisionRect.width / 2;
  const columns = droppableContainers
    .getEnabled()
    .flatMap(({ id }) => {
      const rect = droppableRects.get(id);
      return rect ? [{ rect, distance: direction * (rect.left + rect.width / 2 - center) }] : [];
    })
    .filter(({ distance }) => distance > collisionRect.width / 2)
    .sort((left, right) => left.distance - right.distance);
  const target = columns[0]?.rect;
  if (target) {
    return {
      x: target.left + (target.width - collisionRect.width) / 2,
      y: target.top + (target.height - collisionRect.height) / 2,
    };
  }
};

type BoardProps = {
  leads: LeadDto[];
  showClosed: boolean;
  canMove: boolean;
  onMove: (move: LeadMove) => void;
  search: string;
};

function BoardCard({
  lead,
  search,
  canMove,
  onChange,
}: {
  lead: LeadDto;
  search: string;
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
  canMove,
  move,
}: {
  status: LeadStatus;
  leads: LeadDto[];
  search: string;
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
              canMove={canMove && status !== "CONVERTED"}
              onChange={(value) => move(lead, value)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function LeadBoard({ leads, showClosed, canMove, onMove, search }: BoardProps) {
  const { t } = useTranslation();
  const board = useRef<HTMLDivElement>(null);
  const draggedLead = useRef<LeadDto | undefined>(undefined);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeyboardCoordinates })
  );
  const statuses = showClosed ? [...activeLeadStatuses, ...closedLeadStatuses] : activeLeadStatuses;

  function move(lead: LeadDto | undefined, value: string) {
    if (!lead || !canMove) return;
    const expected = movableStatuses.safeParse(lead.status);
    const target = movableStatuses.safeParse(value);
    if (expected.success && target.success && expected.data !== target.data) {
      board.current?.focus({ preventScroll: true });
      onMove({ id: lead.id, expectedStatus: expected.data, status: target.data });
    }
  }

  function handleDragStart({ active }: DragStartEvent) {
    draggedLead.current = leads.find((lead) => lead.id === active.id);
  }

  function handleDragEnd({ over }: DragEndEvent) {
    const lead = draggedLead.current;
    draggedLead.current = undefined;
    if (over) move(lead, String(over.id));
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) =>
        args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)
      }
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        draggedLead.current = undefined;
      }}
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
            canMove={canMove}
            move={move}
          />
        ))}
      </div>
    </DndContext>
  );
}
