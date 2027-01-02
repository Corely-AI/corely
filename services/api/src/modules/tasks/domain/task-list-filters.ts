import type { EmployeeTasksQuery } from "@corely/contracts";
import type { TaskRecord } from "@corely/tasks/task-rules";

function localDay(instant: Date, format: Intl.DateTimeFormat) {
  const parts = format.formatToParts(instant);
  const component = (name: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === name)?.value ?? "";
  return component("year") + "-" + component("month") + "-" + component("day");
}

function dayFormat(timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/** Open tasks due before today in `timezone`, as the "overdue" filter of Daily Work shows them. */
export function overdueTaskIds(tasks: readonly TaskRecord[], timezone: string, at: Date) {
  const criteria = { q: "", status: "all", due: "overdue" } as const;
  return new Set(filterTaskList(tasks, criteria, timezone, at).map(({ id }) => id));
}

export function filterTaskList(
  tasks: readonly TaskRecord[],
  criteria: Pick<EmployeeTasksQuery, "q" | "status" | "due">,
  timezone: string,
  at: Date
) {
  const clock = dayFormat(timezone);
  const today = localDay(at, clock);
  const search = criteria.q.toLowerCase();
  return tasks.filter((task) => {
    if (criteria.status !== "all" && task.status !== criteria.status) {
      return false;
    }
    if (search && !task.title.toLowerCase().includes(search)) {
      return false;
    }
    if (criteria.due === "all") {
      return true;
    }
    if (!task.dueAt || task.status !== "OPEN") {
      return false;
    }
    const due = localDay(new Date(task.dueAt), clock);
    switch (criteria.due) {
      case "today":
        return due === today;
      case "overdue":
        return due < today;
      case "upcoming":
        return due > today;
    }
  });
}
