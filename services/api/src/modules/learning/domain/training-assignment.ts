import type {
  CorelyLocale,
  TrainingAssignment,
  TrainingAssignmentFilter,
  TrainingAssignmentStatus,
  TrainingPath,
  TrainingPathStep,
  TrainingStepCompletion,
} from "@corely/contracts";
import { LearningRuleViolation } from "./learning-rule-violation";

export const utcDate = (value: Date) => value.toISOString().slice(0, 10);

export interface AssignmentChangeContext {
  now: Date;
  actorUserId: string;
}

/** Completions for steps that are part of the path now. Others are kept but do not count. */
export function countedCompletions(
  assignment: TrainingAssignment,
  path: TrainingPath
): TrainingStepCompletion[] {
  const current = new Set(path.steps.map((step) => step.id));
  return assignment.completions.filter((completion) => current.has(completion.stepId));
}

export function outstandingSteps(
  assignment: TrainingAssignment,
  path: TrainingPath
): TrainingPathStep[] {
  const done = new Set(assignment.completions.map((completion) => completion.stepId));
  return path.steps.filter((step) => !done.has(step.id));
}

/**
 * Where an assignment stands. Once completed it stays completed, also when steps are added to
 * the path later: the record says what was done at that time.
 */
export function assignmentStatus(
  assignment: TrainingAssignment,
  path: TrainingPath
): TrainingAssignmentStatus {
  if (assignment.withdrawnAt) {
    return "withdrawn";
  }
  if (assignment.completedAt) {
    return "completed";
  }
  const done = countedCompletions(assignment, path).length;
  if (path.steps.length > 0 && done === path.steps.length) {
    // Without a reviewer `settleAfterPathChange` stores this with the path edit that caused it.
    return assignment.reviewerStaffId ? "awaitingConfirmation" : "completed";
  }
  return done > 0 ? "inProgress" : "notStarted";
}

/** The person still has a step to do. Waiting for a reviewer is not up to them. */
export function awaitsPerson(assignment: TrainingAssignment, path: TrainingPath): boolean {
  const status = assignmentStatus(assignment, path);
  return path.status === "published" && (status === "notStarted" || status === "inProgress");
}

/**
 * Still expected of the person: not completed, not withdrawn, the path is still in use and the
 * person is current staff. Someone who has left owes nothing; their record is kept as history.
 */
export function isOutstanding(
  assignment: TrainingAssignment,
  path: TrainingPath,
  staffCurrent = true
): boolean {
  const status = assignmentStatus(assignment, path);
  return (
    staffCurrent && path.status === "published" && status !== "completed" && status !== "withdrawn"
  );
}

/** Outstanding and past the due date. */
export function isOverdue(
  assignment: TrainingAssignment,
  path: TrainingPath,
  today: string,
  staffCurrent = true
): boolean {
  return (
    assignment.dueDate !== null &&
    assignment.dueDate < today &&
    isOutstanding(assignment, path, staffCurrent)
  );
}

export function matchesAssignment(
  assignment: TrainingAssignment,
  path: TrainingPath,
  filter: TrainingAssignmentFilter,
  today: string,
  staffCurrent = true
): boolean {
  const status = assignmentStatus(assignment, path);
  switch (filter) {
    case "all":
      return true;
    case "open":
      return isOutstanding(assignment, path, staffCurrent);
    case "overdue":
      return isOverdue(assignment, path, today, staffCurrent);
    case "awaitingConfirmation":
      return staffCurrent && status === filter;
    default:
      return status === filter;
  }
}

/** Overdue first, then by due date, then the most recently assigned. */
export function compareAssignments(
  today: string,
  paths: ReadonlyMap<string, TrainingPath>,
  isCurrent: (staffId: string) => boolean = () => true
) {
  const rank = (assignment: TrainingAssignment) => {
    const path = paths.get(assignment.pathId);
    return path && isOverdue(assignment, path, today, isCurrent(assignment.staffId)) ? 0 : 1;
  };
  return (left: TrainingAssignment, right: TrainingAssignment) =>
    rank(left) - rank(right) ||
    (left.dueDate ?? "9999-12-31").localeCompare(right.dueDate ?? "9999-12-31") ||
    right.assignedAt.localeCompare(left.assignedAt) ||
    left.id.localeCompare(right.id);
}

function assertAssignable(path: TrainingPath) {
  if (path.status !== "published") {
    throw new LearningRuleViolation("PATH_NOT_PUBLISHED", "Only a published path can be assigned");
  }
}

function assertInUse(assignment: TrainingAssignment, path: TrainingPath) {
  if (assignment.withdrawnAt) {
    throw new LearningRuleViolation("ASSIGNMENT_WITHDRAWN", "This training was withdrawn");
  }
  if (path.status === "archived") {
    throw new LearningRuleViolation("PATH_ARCHIVED", "This training path is archived");
  }
}

export function newAssignment(
  input: {
    id: string;
    path: TrainingPath;
    staffId: string;
    dueDate: string | null;
    language: CorelyLocale;
  },
  context: AssignmentChangeContext
): TrainingAssignment {
  assertAssignable(input.path);
  const at = context.now.toISOString();
  return {
    id: input.id,
    version: 1,
    pathId: input.path.id,
    staffId: input.staffId,
    dueDate: input.dueDate,
    reviewerStaffId: input.path.reviewerStaffId,
    assignedByUserId: context.actorUserId,
    assignedAt: at,
    completions: [],
    earlierCompletions: [],
    reattestation: null,
    confirmation: null,
    completedAt: null,
    withdrawnAt: null,
    followUp: { status: "none", taskId: null },
    language: input.language,
    createdAt: at,
    updatedAt: at,
  };
}

/**
 * Assigning a withdrawn training again reopens the same record with the new due date and the
 * path's current reviewer. Steps already done stay done. There is never a second record. A task
 * that exists for the same due date still stands; any other follow-up is arranged afresh.
 */
export function reassign(
  current: TrainingAssignment,
  input: { path: TrainingPath; dueDate: string | null; language: CorelyLocale },
  context: AssignmentChangeContext
): TrainingAssignment {
  assertAssignable(input.path);
  if (!current.withdrawnAt) {
    throw new LearningRuleViolation("ASSIGNMENT_ACTIVE", "This training is already assigned");
  }
  const at = context.now.toISOString();
  return settle(
    {
      ...current,
      version: current.version + 1,
      dueDate: input.dueDate,
      reviewerStaffId: input.path.reviewerStaffId,
      assignedByUserId: context.actorUserId,
      assignedAt: at,
      withdrawnAt: null,
      confirmation: null,
      followUp:
        current.followUp.status === "created" && current.dueDate === input.dueDate
          ? current.followUp
          : { status: "none", taskId: null },
      language: input.language,
      updatedAt: at,
    },
    input.path,
    at
  );
}

/** A completed record is kept as it is; only open training can be withdrawn. */
export function withdraw(
  current: TrainingAssignment,
  path: TrainingPath,
  context: AssignmentChangeContext
): TrainingAssignment {
  if (current.withdrawnAt) {
    throw new LearningRuleViolation("ASSIGNMENT_WITHDRAWN", "This training was withdrawn");
  }
  if (assignmentStatus(current, path) === "completed") {
    throw new LearningRuleViolation(
      "ASSIGNMENT_COMPLETED",
      "A completed training record cannot be withdrawn"
    );
  }
  const at = context.now.toISOString();
  return {
    ...current,
    version: current.version + 1,
    withdrawnAt: at,
    // A task that already exists stays with Tasks; a scheduled one is no longer wanted.
    followUp:
      current.followUp.status === "scheduled" ? { status: "none", taskId: null } : current.followUp,
    updatedAt: at,
  };
}

/**
 * Records that a step was done. Saying so again changes nothing and returns null. The caller
 * supplies the procedure version that is published now.
 */
export function attestStep(
  current: TrainingAssignment,
  path: TrainingPath,
  input: { stepId: string; procedureVersion: number | null },
  context: AssignmentChangeContext
): TrainingAssignment | null {
  assertInUse(current, path);
  if (!path.steps.some((step) => step.id === input.stepId)) {
    throw new LearningRuleViolation("STEP_NOT_FOUND", "This step is no longer part of the path");
  }
  if (current.completions.some((completion) => completion.stepId === input.stepId)) {
    return null;
  }
  const at = context.now.toISOString();
  return settle(
    {
      ...current,
      version: current.version + 1,
      completions: [
        ...current.completions,
        {
          stepId: input.stepId,
          attestedByUserId: context.actorUserId,
          attestedAt: at,
          procedureVersion: input.procedureVersion,
        },
      ],
      updatedAt: at,
    },
    path,
    at
  );
}

/** The named reviewer's or a training owner's confirmation. Repeating it returns null. */
export function confirmCompletion(
  current: TrainingAssignment,
  path: TrainingPath,
  context: AssignmentChangeContext
): TrainingAssignment | null {
  assertInUse(current, path);
  if (!current.reviewerStaffId) {
    throw new LearningRuleViolation("REVIEW_NOT_REQUIRED", "This training needs no confirmation");
  }
  if (current.confirmation) {
    return null;
  }
  if (outstandingSteps(current, path).length > 0) {
    throw new LearningRuleViolation(
      "STEPS_OUTSTANDING",
      "Every step must be done before completion can be confirmed"
    );
  }
  const at = context.now.toISOString();
  return settle(
    {
      ...current,
      version: current.version + 1,
      confirmation: { confirmedByUserId: context.actorUserId, confirmedAt: at },
      updatedAt: at,
    },
    path,
    at
  );
}

/** Stamps completion once nothing is outstanding and any required confirmation is given. */
export function settle(
  assignment: TrainingAssignment,
  path: TrainingPath,
  at: string
): TrainingAssignment {
  if (assignment.completedAt || outstandingSteps(assignment, path).length > 0) {
    return assignment;
  }
  if (assignment.reviewerStaffId && !assignment.confirmation) {
    return assignment;
  }
  return {
    ...assignment,
    completedAt: at,
    followUp:
      assignment.followUp.status === "scheduled"
        ? { status: "none", taskId: null }
        : assignment.followUp,
  };
}

/**
 * Stores completion for a record whose last outstanding step has just left the path, so a step
 * added later cannot reopen it. Returns null when nothing changes.
 */
export function settleAfterPathChange(
  current: TrainingAssignment,
  path: TrainingPath,
  now: Date
): TrainingAssignment | null {
  if (current.withdrawnAt || path.status !== "published") {
    return null;
  }
  const at = now.toISOString();
  const next = settle(current, path, at);
  return next === current ? null : { ...next, version: current.version + 1, updatedAt: at };
}

const followUpTitles: Record<CorelyLocale, string> = {
  en: "Complete assigned training, due",
  de: "Zugewiesene Schulung abschließen, fällig am",
  vi: "Hoàn thành khóa đào tạo được giao, đến hạn",
  tr: "Atanan eğitimi tamamlayın, son tarih",
  pl: "Ukończ przydzielone szkolenie, termin",
  ru: "Пройдите назначенное обучение, срок",
  "pt-PT": "Concluir a formação atribuída, até",
  it: "Completare la formazione assegnata, scadenza",
  fr: "Terminer la formation attribuée, échéance",
  es: "Completar la formación asignada, vence el",
};

/**
 * Neutral on purpose: no path name and no person. Details stay behind the linked record, so they
 * disappear when the reader loses access to it.
 */
export function followUpTaskTitle(
  assignment: Pick<TrainingAssignment, "language" | "dueDate">
): string {
  return `${followUpTitles[assignment.language]} ${assignment.dueDate ?? ""}`.trim();
}
