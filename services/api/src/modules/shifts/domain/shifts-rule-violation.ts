/**
 * Deterministic roster rule failures. `kind` lets adapters map without inspecting messages:
 * `invalid` → 400, `conflict` → 409, `not-found` → 404.
 */
export type ShiftsRuleCode =
  | "INVALID_INTERVAL"
  | "INTERVAL_TOO_LONG"
  | "NONEXISTENT_LOCAL_TIME"
  | "INVALID_PERIOD"
  | "SHIFT_OUTSIDE_PERIOD"
  | "LIMIT_EXCEEDED"
  | "PERIOD_ARCHIVED"
  | "TEMPLATE_ARCHIVED"
  | "NOTHING_TO_PUBLISH"
  | "SHIFT_NOT_FOUND"
  | "STAFF_UNKNOWN"
  | "STAFF_ARCHIVED"
  | "COVERAGE_INVALID";

const conflictCodes = new Set<ShiftsRuleCode>([
  "PERIOD_ARCHIVED",
  "TEMPLATE_ARCHIVED",
  "NOTHING_TO_PUBLISH",
]);

export class ShiftsRuleViolation extends Error {
  readonly kind: "invalid" | "conflict" | "not-found";
  constructor(
    readonly code: ShiftsRuleCode,
    message: string
  ) {
    super(message);
    this.name = "ShiftsRuleViolation";
    this.kind =
      code === "SHIFT_NOT_FOUND" ? "not-found" : conflictCodes.has(code) ? "conflict" : "invalid";
  }
}
