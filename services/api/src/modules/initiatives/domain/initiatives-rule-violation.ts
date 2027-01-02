/**
 * Deterministic rule failures. `kind` lets adapters map without inspecting messages:
 * `invalid` → 400, `conflict` → 409.
 */
const kinds = {
  INITIATIVE_ARCHIVED: "conflict",
  INITIATIVE_NOT_ARCHIVED: "conflict",
  INITIATIVE_COMPLETED: "conflict",
  INITIATIVE_NOT_COMPLETED: "conflict",
  INITIATIVE_LIMIT_EXCEEDED: "invalid",
  INVALID_DATES: "invalid",
  STAFF_UNAVAILABLE: "invalid",
  MILESTONE_NOT_FOUND: "conflict",
  MILESTONE_LIMIT_EXCEEDED: "invalid",
  MILESTONE_ORDER_INVALID: "invalid",
  TASK_ALREADY_LINKED: "conflict",
  TASK_LINK_LIMIT_EXCEEDED: "invalid",
  TASK_UNAVAILABLE: "invalid",
  TASK_CREATION_DENIED: "invalid",
} as const satisfies Record<string, "invalid" | "conflict">;
export type InitiativesRuleCode = keyof typeof kinds;

export class InitiativesRuleViolation extends Error {
  readonly kind: "invalid" | "conflict";
  constructor(
    readonly code: InitiativesRuleCode,
    message: string
  ) {
    super(message);
    this.name = "InitiativesRuleViolation";
    this.kind = kinds[code];
  }
}
