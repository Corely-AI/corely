import type {
  TrainingAssignment,
  TrainingPath,
  TrainingPathStep,
  TrainingStepCompletion,
} from "@corely/contracts";
import { LearningRuleViolation } from "./learning-rule-violation";
import type { AssignmentChangeContext } from "./training-assignment";

/** Published versions by procedure id, as one reader may see them. */
export type PublishedVersions = ReadonlyMap<string, number>;

/**
 * A completion states which procedure version was published when it was made. It is "older" once
 * the procedure has been published again. Nothing is known about a procedure the reader cannot
 * open, so such a completion is never marked.
 */
export function isOlderVersion(
  completion: Pick<TrainingStepCompletion, "procedureVersion"> | undefined,
  publishedVersion: number | null | undefined
): boolean {
  return (
    completion !== undefined &&
    completion.procedureVersion !== null &&
    publishedVersion !== null &&
    publishedVersion !== undefined &&
    completion.procedureVersion < publishedVersion
  );
}

/** Steps of the current path this person marked as done on an older version. */
export function olderVersionSteps(
  assignment: TrainingAssignment,
  path: TrainingPath,
  versions: PublishedVersions
): TrainingPathStep[] {
  const done = new Map(assignment.completions.map((completion) => [completion.stepId, completion]));
  return path.steps.filter(
    (step) =>
      step.kind === "procedure" && isOlderVersion(done.get(step.id), versions.get(step.procedureId))
  );
}

/**
 * Reopens one step of one record because a training owner asked for it to be attested again.
 * The earlier completion moves to the history and the record is open again, also when it was
 * completed: the earlier completion date is kept in `reattestation.completedBefore`. Returns
 * null when there is nothing to reopen: the training was withdrawn, or the step was not marked
 * as done on an older version.
 */
export function requestReattestation(
  current: TrainingAssignment,
  path: TrainingPath,
  input: { stepId: string; publishedVersion: number; dueDate: string | null },
  context: AssignmentChangeContext
): TrainingAssignment | null {
  if (path.status !== "published") {
    throw new LearningRuleViolation(
      "PATH_NOT_PUBLISHED",
      "Re-attestation can be requested on a published path only"
    );
  }
  const step = path.steps.find((candidate) => candidate.id === input.stepId);
  if (step?.kind !== "procedure") {
    throw new LearningRuleViolation("STEP_NOT_FOUND", "This step is not a procedure of the path");
  }
  const completion = current.completions.find((entry) => entry.stepId === input.stepId);
  if (current.withdrawnAt || !completion || !isOlderVersion(completion, input.publishedVersion)) {
    return null;
  }
  const at = context.now.toISOString();
  // A record that was completed starts again without its old due date, unless a new one is set.
  const dueDate = input.dueDate ?? (current.completedAt ? null : current.dueDate);
  const sameFollowUp =
    !current.completedAt && dueDate === current.dueDate && current.followUp.status !== "blocked";
  return {
    ...current,
    version: current.version + 1,
    completions: current.completions.filter((entry) => entry !== completion),
    earlierCompletions: [
      ...current.earlierCompletions,
      { ...completion, replacedAt: at, replacedByUserId: context.actorUserId },
    ],
    reattestation: {
      requestedAt: at,
      requestedByUserId: context.actorUserId,
      completedBefore: current.completedAt ?? current.reattestation?.completedBefore ?? null,
    },
    confirmation: null,
    completedAt: null,
    dueDate,
    // The task of an unchanged due date still stands. Otherwise, and when no task could be
    // created for the person who asked before, a new follow-up is arranged.
    followUp: sameFollowUp ? current.followUp : { status: "none", taskId: null },
    updatedAt: at,
  };
}

/** A training owner asked for a step to be attested again and the record is still open. */
export function reattestationOpen(assignment: TrainingAssignment): boolean {
  return (
    assignment.reattestation !== null &&
    assignment.completedAt === null &&
    assignment.withdrawnAt === null
  );
}
