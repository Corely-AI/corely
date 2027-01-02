import type { TrainingOverviewPerson } from "@corely/contracts";
import { serializeSafeCsv } from "../../../shared/utils/safe-csv";

const header = [
  "Training path",
  "Person",
  "Group",
  "Status",
  "Steps done",
  "Steps total",
  "Due date",
  "Assigned at",
  "Completed at",
  "Steps done on an older version",
  "Asked to attest again at",
  "Reviewer",
];

export type OverviewCsvRow = TrainingOverviewPerson & {
  group: "completed" | "inProgress" | "overdue";
  reattestationRequestedAt: string | null;
};

/**
 * Formula-safe CSV of the overview rows. Column names and values stay in English so a saved
 * import keeps working. A row states what was recorded; it holds no result or rating.
 */
export function overviewCsv(rows: readonly OverviewCsvRow[]): string {
  return serializeSafeCsv([
    header,
    ...rows.map(({ assignment, group, olderVersionSteps, reattestationRequestedAt }) => [
      assignment.path.name,
      assignment.staff.displayName,
      group,
      assignment.status,
      String(assignment.progress.done),
      String(assignment.progress.total),
      assignment.dueDate ?? "",
      assignment.assignedAt,
      assignment.completedAt ?? "",
      String(olderVersionSteps),
      reattestationRequestedAt ?? "",
      assignment.reviewer?.displayName ?? "",
    ]),
  ]);
}
