/**
 * Deterministic equipment rule failures. `kind` lets adapters map without inspecting messages:
 * `invalid` → 400, `conflict` → 409, `not-found` → 404.
 */
export type AssetsRuleCode =
  | "DUPLICATE_ASSET_TAG"
  | "DUPLICATE_SERIAL_NUMBER"
  | "EQUIPMENT_ARCHIVED"
  | "EQUIPMENT_NOT_ARCHIVED"
  | "INVALID_WARRANTY"
  | "CUSTODY_LIMIT_EXCEEDED"
  | "EQUIPMENT_LIMIT_EXCEEDED"
  | "DOCUMENT_LIMIT_EXCEEDED"
  | "DOCUMENT_NOT_FOUND"
  | "DOCUMENT_INVALID"
  | "ALREADY_IN_CUSTODY"
  | "CUSTODY_ENDED"
  | "SAME_CUSTODIAN"
  | "EQUIPMENT_NOT_ASSIGNABLE"
  | "EQUIPMENT_IN_CUSTODY"
  | "CUSTODIAN_UNAVAILABLE"
  | "REQUEST_UNAVAILABLE"
  | "INVALID_EFFECTIVE_TIME"
  | "NOT_IN_CUSTODY"
  | "DUE_DATE_CHANGED"
  | "TASKS_UNAVAILABLE"
  | "BILL_UNAVAILABLE";

const kinds: Record<AssetsRuleCode, "invalid" | "conflict" | "not-found"> = {
  DUPLICATE_ASSET_TAG: "conflict",
  DUPLICATE_SERIAL_NUMBER: "conflict",
  EQUIPMENT_ARCHIVED: "conflict",
  EQUIPMENT_NOT_ARCHIVED: "conflict",
  INVALID_WARRANTY: "invalid",
  CUSTODY_LIMIT_EXCEEDED: "invalid",
  EQUIPMENT_LIMIT_EXCEEDED: "invalid",
  DOCUMENT_LIMIT_EXCEEDED: "invalid",
  DOCUMENT_NOT_FOUND: "not-found",
  DOCUMENT_INVALID: "invalid",
  ALREADY_IN_CUSTODY: "conflict",
  CUSTODY_ENDED: "conflict",
  SAME_CUSTODIAN: "conflict",
  EQUIPMENT_NOT_ASSIGNABLE: "conflict",
  EQUIPMENT_IN_CUSTODY: "conflict",
  CUSTODIAN_UNAVAILABLE: "invalid",
  REQUEST_UNAVAILABLE: "invalid",
  INVALID_EFFECTIVE_TIME: "invalid",
  NOT_IN_CUSTODY: "conflict",
  DUE_DATE_CHANGED: "conflict",
  TASKS_UNAVAILABLE: "invalid",
  BILL_UNAVAILABLE: "invalid",
};

export class AssetsRuleViolation extends Error {
  readonly kind: "invalid" | "conflict" | "not-found";
  constructor(
    readonly code: AssetsRuleCode,
    message: string
  ) {
    super(message);
    this.name = "AssetsRuleViolation";
    this.kind = kinds[code];
  }
}
