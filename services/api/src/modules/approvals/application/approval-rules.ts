import type { ApprovalRules } from "@corely/contracts";

/** Deterministic match of a policy's rules against the facts under review. */
export function matchesApprovalRules(
  rules: ApprovalRules,
  payload: Record<string, unknown>
): boolean {
  const allRules = rules.all ?? [];
  const anyRules = rules.any ?? [];

  const allMatch = allRules.length === 0 || allRules.every((rule) => matchRule(rule, payload));
  const anyMatch = anyRules.length === 0 || anyRules.some((rule) => matchRule(rule, payload));

  return allMatch && anyMatch;
}

function matchRule(rule: ApprovalRules["all"][number], payload: Record<string, unknown>): boolean {
  const value = getValueByPath(payload, rule.field);

  switch (rule.operator) {
    case "exists":
      return value !== undefined && value !== null;
    case "eq":
      return value === rule.value;
    case "neq":
      return value !== rule.value;
    case "gt":
      return typeof value === "number" && typeof rule.value === "number" && value > rule.value;
    case "gte":
      return typeof value === "number" && typeof rule.value === "number" && value >= rule.value;
    case "lt":
      return typeof value === "number" && typeof rule.value === "number" && value < rule.value;
    case "lte":
      return typeof value === "number" && typeof rule.value === "number" && value <= rule.value;
    case "in":
      return Array.isArray(rule.value) && rule.value.includes(value);
    case "contains":
      if (Array.isArray(value)) {
        return value.includes(rule.value);
      }
      if (typeof value === "string" && typeof rule.value === "string") {
        return value.includes(rule.value);
      }
      return false;
    default:
      return false;
  }
}

function getValueByPath(payload: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object" && key in acc) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, payload);
}
