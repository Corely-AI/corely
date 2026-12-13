import type {
  CustodyAssignment,
  DueDateSource,
  Equipment,
  EquipmentHistoryEntry,
  EquipmentReminder,
  FollowUpKind,
} from "@corely/contracts";

/** An ended warranty leaves the list after this many days; an overdue return never does. */
export const EXPIRED_WARRANTY_DAYS = 30;

export interface DueDate {
  kind: FollowUpKind;
  equipment: Equipment;
  /** The custody assignment of a return; `null` for a warranty. */
  assignment: CustodyAssignment | null;
  sourceId: string;
  dueDate: string;
}

export const utcDate = (at: Date): string => at.toISOString().slice(0, 10);
export function addDays(date: string, days: number): string {
  return utcDate(new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000));
}

/** One key per item, source record and due date, so a date has at most one reminder. */
export function reminderKey(
  due: Pick<DueDate, "kind" | "sourceId" | "dueDate"> & { equipmentId: string }
): string {
  return [due.equipmentId, due.kind, due.sourceId, due.dueDate].join(":");
}

/** Current due dates of one item. Returned, archived, lost and retired items have none to act on. */
export function dueDatesOf(
  equipment: Equipment,
  assignments: readonly CustodyAssignment[]
): DueDate[] {
  const returns = assignments.flatMap((assignment): DueDate[] =>
    assignment.equipmentId === equipment.id &&
    assignment.status === "ACTIVE" &&
    assignment.expectedReturnDate
      ? [
          {
            kind: "RETURN",
            equipment,
            assignment,
            sourceId: assignment.id,
            dueDate: assignment.expectedReturnDate,
          },
        ]
      : []
  );
  const covered =
    !equipment.archivedAt &&
    (equipment.status === "IN_SERVICE" || equipment.status === "IN_REPAIR");
  return covered && equipment.warrantyEndDate
    ? [
        ...returns,
        {
          kind: "WARRANTY",
          equipment,
          assignment: null,
          sourceId: equipment.id,
          dueDate: equipment.warrantyEndDate,
        },
      ]
    : returns;
}

export function isInWindow(due: DueDate, today: string, withinDays: number): boolean {
  return (
    due.dueDate <= addDays(today, withinDays) &&
    (due.kind === "RETURN" || due.dueDate >= addDays(today, -EXPIRED_WARRANTY_DAYS))
  );
}

export function compareDueDates(first: DueDate, second: DueDate): number {
  return (
    first.dueDate.localeCompare(second.dueDate) ||
    first.equipment.assetTag.localeCompare(second.equipment.assetTag) ||
    first.kind.localeCompare(second.kind)
  );
}

/** Where the date was recorded. History is ascending by version. */
export function dueDateSource(
  due: DueDate,
  history: readonly EquipmentHistoryEntry[]
): DueDateSource {
  if (due.assignment) {
    return {
      recordType: "custody-assignment",
      recordId: due.assignment.id,
      field: "expectedReturnDate",
      recordedAt: due.assignment.createdAt,
    };
  }
  const change = [...history]
    .reverse()
    .find((entry) => entry.changes.some((item) => item.field === "warrantyEndDate"));
  return {
    recordType: "equipment",
    recordId: due.equipment.id,
    field: "warrantyEndDate",
    recordedAt: change?.at ?? due.equipment.createdAt,
  };
}

/** A scheduled or fulfilled reminder answers a repeated request; a closed one may be replaced. */
export function isOpenReminder(
  reminder: Pick<EquipmentReminder, "status"> | null | undefined
): boolean {
  return reminder?.status === "SCHEDULED" || reminder?.status === "TASK_CREATED";
}

const titles = {
  en: {
    RETURN: "Follow up on an equipment return, due",
    WARRANTY: "Follow up on an equipment warranty, ending",
  },
  de: {
    RETURN: "Rückgabe von Ausstattung nachfassen, fällig am",
    WARRANTY: "Garantie von Ausstattung prüfen, endet am",
  },
  vi: {
    RETURN: "Theo dõi việc trả lại thiết bị, đến hạn",
    WARRANTY: "Theo dõi bảo hành thiết bị, hết hạn",
  },
} as const;

/**
 * Neutral on purpose: no item, identifier or person. Details stay behind the linked record, so
 * they disappear when the reader loses access to it.
 */
export function reminderTaskTitle(
  reminder: Pick<EquipmentReminder, "language" | "kind" | "dueDate">
): string {
  return `${titles[reminder.language][reminder.kind]} ${reminder.dueDate}`;
}
