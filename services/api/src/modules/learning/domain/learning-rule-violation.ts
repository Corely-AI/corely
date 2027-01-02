/**
 * Deterministic Learning rule failures. `kind` lets adapters map without inspecting
 * messages: `invalid` → 400, `conflict` → 409, `not-found` → 404.
 */
export type LearningRuleCode =
  | "PATH_LIMIT_REACHED"
  | "PATH_ARCHIVED"
  | "PATH_NOT_DRAFT"
  | "PATH_NEEDS_STEP"
  | "DUPLICATE_STEP"
  | "STEP_NOT_FOUND"
  | "STEP_CHANGED"
  | "PROCEDURE_NOT_PUBLISHED"
  | "OWNER_NOT_ALLOWED"
  | "REVIEWER_NOT_AVAILABLE"
  | "PATH_NOT_PUBLISHED"
  | "STAFF_NOT_AVAILABLE"
  | "ASSIGNMENT_LIMIT_REACHED"
  | "ASSIGNMENT_WITHDRAWN"
  | "ASSIGNMENT_COMPLETED"
  | "ASSIGNMENT_ACTIVE"
  | "STEP_UNAVAILABLE"
  | "STEPS_OUTSTANDING"
  | "REVIEW_NOT_REQUIRED"
  | "PROCEDURE_VERSION_CHANGED";

const kinds: Record<LearningRuleCode, "invalid" | "conflict" | "not-found"> = {
  PATH_LIMIT_REACHED: "invalid",
  PATH_ARCHIVED: "conflict",
  PATH_NOT_DRAFT: "conflict",
  PATH_NEEDS_STEP: "invalid",
  DUPLICATE_STEP: "invalid",
  STEP_NOT_FOUND: "invalid",
  STEP_CHANGED: "invalid",
  PROCEDURE_NOT_PUBLISHED: "invalid",
  OWNER_NOT_ALLOWED: "invalid",
  REVIEWER_NOT_AVAILABLE: "invalid",
  PATH_NOT_PUBLISHED: "conflict",
  STAFF_NOT_AVAILABLE: "invalid",
  ASSIGNMENT_LIMIT_REACHED: "invalid",
  ASSIGNMENT_WITHDRAWN: "conflict",
  ASSIGNMENT_COMPLETED: "conflict",
  ASSIGNMENT_ACTIVE: "conflict",
  STEP_UNAVAILABLE: "conflict",
  STEPS_OUTSTANDING: "conflict",
  REVIEW_NOT_REQUIRED: "conflict",
  PROCEDURE_VERSION_CHANGED: "conflict",
};

export class LearningRuleViolation extends Error {
  readonly kind: "invalid" | "conflict" | "not-found";
  constructor(
    readonly code: LearningRuleCode,
    message: string
  ) {
    super(message);
    this.name = "LearningRuleViolation";
    this.kind = kinds[code];
  }
}
