import type {
  CreateTrainingPath,
  TrainingPath,
  TrainingPathStatusFilter,
  TrainingPathStep,
  TrainingPathStepInput,
  UpdateTrainingPath,
} from "@corely/contracts";
import { LearningRuleViolation } from "./learning-rule-violation";

export interface PathChangeContext {
  now: Date;
  actorUserId: string;
  newId: () => string;
}

/** Fields whose change is named in the audit row. Values are never written there. */
export type PathChangedField = "name" | "description" | "ownerUserId" | "steps" | "reviewerStaffId";

export interface PathChange {
  path: TrainingPath;
  changedFields: PathChangedField[];
  /** Procedures that were not part of the path before this change. */
  addedProcedureIds: string[];
}

const stepKey = (step: TrainingPathStepInput) =>
  step.kind === "procedure" ? `procedure:${step.procedureId}` : `link:${step.url}`;

/**
 * Turns the submitted steps into stored ones. A step keeps its id for as long as it stays in the
 * path, so what it points at cannot be swapped under the same id; only a link's title may change.
 */
export function resolveSteps(
  existing: readonly TrainingPathStep[],
  inputs: readonly TrainingPathStepInput[],
  newId: () => string
): TrainingPathStep[] {
  const known = new Map(existing.map((step) => [step.id, step]));
  const seenIds = new Set<string>();
  const seenTargets = new Set<string>();
  return inputs.map((input) => {
    const target = stepKey(input);
    if (seenTargets.has(target) || (input.id && seenIds.has(input.id))) {
      throw new LearningRuleViolation(
        "DUPLICATE_STEP",
        "A path can contain the same procedure or link only once"
      );
    }
    seenTargets.add(target);
    if (!input.id) {
      return { ...input, id: newId() };
    }
    seenIds.add(input.id);
    const current = known.get(input.id);
    if (!current) {
      throw new LearningRuleViolation("STEP_NOT_FOUND", "A step is no longer part of this path");
    }
    if (stepKey(current) !== target) {
      throw new LearningRuleViolation(
        "STEP_CHANGED",
        "Remove the step and add a new one to point it at other material"
      );
    }
    return { ...input, id: input.id };
  });
}

const procedureIds = (steps: readonly TrainingPathStep[]) =>
  steps.flatMap((step) => (step.kind === "procedure" ? [step.procedureId] : []));

export function createPath(input: CreateTrainingPath, context: PathChangeContext): PathChange {
  const at = context.now.toISOString();
  const steps = resolveSteps([], input.steps, context.newId);
  return {
    path: {
      id: context.newId(),
      version: 1,
      name: input.name,
      description: input.description,
      ownerUserId: context.actorUserId,
      reviewerStaffId: null,
      status: "draft",
      steps,
      createdAt: at,
      updatedAt: at,
      publishedAt: null,
      archivedAt: null,
    },
    changedFields: ["name", "description", "ownerUserId", "steps"],
    addedProcedureIds: procedureIds(steps),
  };
}

function assertEditable(path: TrainingPath) {
  if (path.status === "archived") {
    throw new LearningRuleViolation("PATH_ARCHIVED", "An archived path cannot be changed");
  }
}

/** Returns null when nothing would change. */
export function updatePath(
  current: TrainingPath,
  input: Omit<UpdateTrainingPath, "version">,
  context: PathChangeContext
): PathChange | null {
  assertEditable(current);
  if (input.ownerUserId !== current.ownerUserId && input.ownerUserId !== context.actorUserId) {
    throw new LearningRuleViolation(
      "OWNER_NOT_ALLOWED",
      "A path stays with its owner or moves to the person changing it"
    );
  }
  const steps = resolveSteps(current.steps, input.steps, context.newId);
  if (current.status === "published" && steps.length === 0) {
    throw new LearningRuleViolation("PATH_NEEDS_STEP", "A published path needs at least one step");
  }
  const changedFields: PathChangedField[] = [];
  if (input.name !== current.name) {
    changedFields.push("name");
  }
  if (input.description !== current.description) {
    changedFields.push("description");
  }
  if (input.ownerUserId !== current.ownerUserId) {
    changedFields.push("ownerUserId");
  }
  if (JSON.stringify(steps) !== JSON.stringify(current.steps)) {
    changedFields.push("steps");
  }
  if (changedFields.length === 0) {
    return null;
  }
  const before = new Set(procedureIds(current.steps));
  return {
    path: {
      ...current,
      version: current.version + 1,
      name: input.name,
      description: input.description,
      ownerUserId: input.ownerUserId,
      steps,
      updatedAt: context.now.toISOString(),
    },
    changedFields,
    addedProcedureIds: procedureIds(steps).filter((id) => !before.has(id)),
  };
}

/** Approval by a training owner. Every procedure step is checked by the caller first. */
export function publishPath(current: TrainingPath, context: PathChangeContext): TrainingPath {
  assertEditable(current);
  if (current.status !== "draft") {
    throw new LearningRuleViolation("PATH_NOT_DRAFT", "This path is already published");
  }
  if (current.steps.length === 0) {
    throw new LearningRuleViolation("PATH_NEEDS_STEP", "Add at least one step before publishing");
  }
  const at = context.now.toISOString();
  return {
    ...current,
    version: current.version + 1,
    status: "published",
    publishedAt: at,
    updatedAt: at,
  };
}

/**
 * Names the reviewer for assignments made from now on, or removes the requirement. Returns null
 * when nothing would change. The caller checks that the staff profile exists.
 */
export function setPathReviewer(
  current: TrainingPath,
  reviewerStaffId: string | null,
  context: PathChangeContext
): TrainingPath | null {
  assertEditable(current);
  if (current.reviewerStaffId === reviewerStaffId) {
    return null;
  }
  return {
    ...current,
    version: current.version + 1,
    reviewerStaffId,
    updatedAt: context.now.toISOString(),
  };
}

/** Archival keeps the record; nothing is deleted. */
export function archivePath(current: TrainingPath, context: PathChangeContext): TrainingPath {
  assertEditable(current);
  const at = context.now.toISOString();
  return {
    ...current,
    version: current.version + 1,
    status: "archived",
    archivedAt: at,
    updatedAt: at,
  };
}

const fold = (value: string) => value.normalize("NFKC").toLowerCase();

export function matchesPath(
  path: TrainingPath,
  filter: { q?: string; status: TrainingPathStatusFilter }
): boolean {
  const statusMatches =
    filter.status === "all" ||
    (filter.status === "current" ? path.status !== "archived" : path.status === filter.status);
  if (!statusMatches) {
    return false;
  }
  const q = filter.q ? fold(filter.q) : "";
  return !q || fold(path.name).includes(q) || fold(path.description ?? "").includes(q);
}

export const comparePaths = (left: TrainingPath, right: TrainingPath) =>
  left.name.localeCompare(right.name) || left.id.localeCompare(right.id);

export { procedureIds as pathProcedureIds };
