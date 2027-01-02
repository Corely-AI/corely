import type { TrainingAssignment, TrainingOverviewCounts, TrainingPath } from "@corely/contracts";
import { assignmentStatus, isOverdue } from "./training-assignment";

export type OverviewGroup = "completed" | "inProgress" | "overdue";

/**
 * Which overview group a record of a current staff member belongs to on a published path.
 * Withdrawn training belongs to none. The groups do not overlap: open training past its due date
 * is `overdue`, every other open record is `inProgress`, started or not.
 */
export function overviewGroup(
  assignment: TrainingAssignment,
  path: TrainingPath,
  today: string
): OverviewGroup | null {
  const status = assignmentStatus(assignment, path);
  if (status === "withdrawn") {
    return null;
  }
  if (status === "completed") {
    return "completed";
  }
  return isOverdue(assignment, path, today) ? "overdue" : "inProgress";
}

export function countGroups(groups: readonly (OverviewGroup | null)[]): TrainingOverviewCounts {
  const counts = { assigned: 0, completed: 0, inProgress: 0, overdue: 0 };
  for (const group of groups) {
    if (group) {
      counts.assigned += 1;
      counts[group] += 1;
    }
  }
  return counts;
}
