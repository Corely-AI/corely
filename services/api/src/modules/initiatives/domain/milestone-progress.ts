import type { InitiativeTask, TaskCounts } from "@corely/contracts";

type CountedTask = Pick<InitiativeTask, "milestoneId" | "status" | "overdue">;

/** Overdue tasks are open tasks, so they are in both counts. */
export function countTasks(tasks: readonly Omit<CountedTask, "milestoneId">[]): TaskCounts {
  return {
    open: tasks.filter((task) => task.status === "OPEN").length,
    completed: tasks.filter((task) => task.status === "COMPLETED").length,
    overdue: tasks.filter((task) => task.overdue).length,
  };
}

/** Counts per milestone. There is deliberately no count per person. */
export function milestoneProgress(milestoneIds: readonly string[], tasks: readonly CountedTask[]) {
  return milestoneIds.map((id) => ({
    milestoneId: id,
    ...countTasks(tasks.filter((task) => task.milestoneId === id)),
  }));
}
