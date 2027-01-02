import type { InitiativeProgressEntry, InitiativeTasks, InitiativeView } from "@corely/contracts";
import { countTasks } from "../../../initiatives/public";

/** Tasks offered to the model. All milestones are offered; an initiative has at most 50. */
const MAX_OFFERED_TASKS = 40;

/** What can be said about an initiative now, in a fixed order. Nothing here names a person. */
export function progressFacts(
  initiative: Pick<InitiativeView, "milestones">,
  work: Pick<InitiativeTasks, "available" | "timezone" | "items" | "progress">,
  now: Date
): InitiativeProgressEntry[] {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: work.timezone }).format(now);
  const counts = new Map(work.progress.map(({ milestoneId, ...tasks }) => [milestoneId, tasks]));
  const milestones = initiative.milestones.map((milestone) => ({
    ...milestone,
    kind: "milestone" as const,
    late: !milestone.reachedAt && milestone.targetDate !== null && milestone.targetDate < today,
    tasks: work.available ? (counts.get(milestone.id) ?? countTasks([])) : null,
  }));
  const tasks = work.items.map(
    ({ id, milestoneId, title, status, dueAt, overdue }): InitiativeProgressEntry => ({
      kind: "task",
      id,
      milestoneId,
      title,
      status,
      dueAt,
      overdue,
    })
  );
  return [...milestones, ...tasks];
}

/** The facts offered to the model: every milestone, then the tasks that matter most. */
export function offeredFacts(facts: readonly InitiativeProgressEntry[]) {
  const rank = (fact: InitiativeProgressEntry) =>
    fact.kind === "milestone" ? 0 : fact.overdue ? 1 : fact.status === "OPEN" ? 2 : 3;
  const due = (fact: InitiativeProgressEntry) =>
    (fact.kind === "task" && fact.dueAt) || "9999-12-31T00:00:00.000Z";
  const milestones = facts.filter((fact) => fact.kind === "milestone").length;
  return [...facts]
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? 0 : due(a).localeCompare(due(b))))
    .slice(0, milestones + MAX_OFFERED_TASKS);
}

/** States, dates and counts only. Names and titles are not sent. */
export function factForModel(fact: InitiativeProgressEntry, index: number) {
  return fact.kind === "milestone"
    ? {
        id: index + 1,
        kind: fact.kind,
        reached: fact.reachedAt !== null,
        late: fact.late,
        targetDate: fact.targetDate,
        tasks: fact.tasks,
      }
    : {
        id: index + 1,
        kind: fact.kind,
        status: fact.status,
        overdue: fact.overdue,
        dueAt: fact.dueAt,
      };
}
