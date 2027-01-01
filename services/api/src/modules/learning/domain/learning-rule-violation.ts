/**
 * Deterministic training-path rule failures. `kind` lets adapters map without inspecting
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
  | "OWNER_NOT_ALLOWED";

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
