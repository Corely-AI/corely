import { INITIATIVES_LIMITS, type Initiative, type Milestone } from "@corely/contracts";
import {
  assertOpen,
  next,
  type InitiativeChange,
  type InitiativeChangeContext,
} from "./initiative";
import { InitiativesRuleViolation } from "./initiatives-rule-violation";

export type MilestoneFields = Pick<Milestone, "name" | "targetDate">;

/** Milestones can change only while the initiative is open. */
export function requireMilestone(initiative: Initiative, milestoneId: string): Milestone {
  assertOpen(initiative);
  const milestone = initiative.milestones.find(({ id }) => id === milestoneId);
  if (!milestone) {
    throw new InitiativesRuleViolation("MILESTONE_NOT_FOUND", "This milestone no longer exists");
  }
  return milestone;
}

function replace(
  current: Initiative,
  milestone: Milestone,
  kind: "MILESTONE_CHANGED" | "MILESTONE_REACHED" | "MILESTONE_REOPENED",
  context: InitiativeChangeContext
) {
  const milestones = current.milestones.map((entry) =>
    entry.id === milestone.id ? milestone : entry
  );
  return next(current, { milestones }, kind, context, milestone);
}

/** New milestones go to the end. */
export function addMilestone(
  current: Initiative,
  fields: MilestoneFields,
  context: InitiativeChangeContext
): InitiativeChange {
  assertOpen(current);
  if (current.milestones.length >= INITIATIVES_LIMITS.milestonesPerInitiative) {
    throw new InitiativesRuleViolation(
      "MILESTONE_LIMIT_EXCEEDED",
      `An initiative has at most ${INITIATIVES_LIMITS.milestonesPerInitiative} milestones`
    );
  }
  const milestone: Milestone = {
    id: context.newId(),
    name: fields.name,
    targetDate: fields.targetDate,
    reachedAt: null,
  };
  return next(
    current,
    { milestones: [...current.milestones, milestone] },
    "MILESTONE_ADDED",
    context,
    milestone
  );
}

/** Returns `null` when nothing changed. */
export function changeMilestone(
  current: Initiative,
  milestoneId: string,
  fields: MilestoneFields,
  context: InitiativeChangeContext
): InitiativeChange | null {
  const before = requireMilestone(current, milestoneId);
  return before.name === fields.name && before.targetDate === fields.targetDate
    ? null
    : replace(
        current,
        { ...before, name: fields.name, targetDate: fields.targetDate },
        "MILESTONE_CHANGED",
        context
      );
}

/** Sets the open or reached state; returns `null` when it already has it. */
export function setMilestoneReached(
  current: Initiative,
  milestoneId: string,
  reached: boolean,
  context: InitiativeChangeContext
): InitiativeChange | null {
  const before = requireMilestone(current, milestoneId);
  if (reached === (before.reachedAt !== null)) {
    return null;
  }
  return reached
    ? replace(current, { ...before, reachedAt: context.now }, "MILESTONE_REACHED", context)
    : replace(current, { ...before, reachedAt: null }, "MILESTONE_REOPENED", context);
}

export function removeMilestone(
  current: Initiative,
  milestoneId: string,
  context: InitiativeChangeContext
): InitiativeChange {
  const milestone = requireMilestone(current, milestoneId);
  return next(
    current,
    { milestones: current.milestones.filter(({ id }) => id !== milestoneId) },
    "MILESTONE_REMOVED",
    context,
    milestone
  );
}

/** Takes every milestone id exactly once; returns `null` when the order is unchanged. */
export function orderMilestones(
  current: Initiative,
  milestoneIds: string[],
  context: InitiativeChangeContext
): InitiativeChange | null {
  assertOpen(current);
  const byId = new Map(current.milestones.map((milestone) => [milestone.id, milestone]));
  const milestones = [...new Set(milestoneIds)].flatMap((id) => byId.get(id) ?? []);
  if (milestones.length !== byId.size || milestoneIds.length !== byId.size) {
    throw new InitiativesRuleViolation(
      "MILESTONE_ORDER_INVALID",
      "The order must name every milestone once"
    );
  }
  return milestones.every((milestone, index) => milestone.id === current.milestones[index].id)
    ? null
    : next(current, { milestones }, "MILESTONES_REORDERED", context);
}
