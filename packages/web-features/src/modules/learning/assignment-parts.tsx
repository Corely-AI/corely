import { Badge } from "@corely/ui";
import type {
  TrainingAssignmentListItem,
  TrainingAssignmentStatus,
  TrainingStaff,
} from "@corely/contracts";
import { fill, formatDay, type LearningCopy, type LearningErrorKind } from "./learning-copy";

export const assignmentStatusLabels = {
  notStarted: "stNotStarted",
  inProgress: "stInProgress",
  awaitingConfirmation: "stAwaiting",
  completed: "stCompleted",
  withdrawn: "stWithdrawn",
} as const satisfies Record<TrainingAssignmentStatus, keyof LearningCopy>;

/** The status, and in words when a changed step was asked for again and is still open. */
export function AssignmentStatusBadge({
  t,
  status,
  askedAgain = false,
}: {
  t: LearningCopy;
  status: TrainingAssignmentStatus;
  askedAgain?: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge
        className="whitespace-nowrap"
        variant={
          status === "completed" ? "default" : status === "withdrawn" ? "outline" : "secondary"
        }
      >
        {t[assignmentStatusLabels[status]]}
      </Badge>
      {askedAgain && (
        <Badge className="whitespace-nowrap" variant="outline">
          {t.askedAgainBadge}
        </Badge>
      )}
    </span>
  );
}

/** Saves a private export without keeping its object URL. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** A staff member by name. Someone who left keeps their name, with a note. */
export function staffName(t: LearningCopy, staff: TrainingStaff): string {
  const name = staff.displayName || t.unknownPerson;
  return staff.archived && staff.displayName ? `${name} (${t.formerStaff})` : name;
}

export const progressText = (t: LearningCopy, progress: TrainingAssignmentListItem["progress"]) =>
  fill(t.progressOf, progress);

/** The due date, with "Overdue" in words next to it rather than colour alone. */
export function DueDate({
  t,
  locale,
  item,
}: {
  t: LearningCopy;
  locale: string;
  item: Pick<TrainingAssignmentListItem, "dueDate" | "overdue">;
}) {
  if (!item.dueDate) {
    return <span className="text-muted-foreground">{t.noDueDate}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {formatDay(item.dueDate, locale)}
      {item.overdue && <Badge variant="destructive">{t.overdue}</Badge>}
    </span>
  );
}

/** Failure text on record screens, where "not found" and "changed" are about a record. */
export function recordMessage(t: LearningCopy, kind: LearningErrorKind | "error"): string {
  switch (kind) {
    case "notFound":
      return t.recordNotFound;
    case "conflict":
      return t.recordConflict;
    case "denied":
      return t.recordsDenied;
    case "invalid":
      return t.failed;
    case "error":
      return t.myError;
    default:
      return t[kind];
  }
}
