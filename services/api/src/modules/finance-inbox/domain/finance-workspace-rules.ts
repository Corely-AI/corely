import type {
  FinanceRulePreview,
  FinanceRuleSample,
  FinanceWorkspaceRule,
  FinanceWorkspaceRules,
} from "@corely/contracts";

const targets = {
  SUPPLIER_UNPAID: "VENDOR_BILL",
  PERSONAL_PAID: "CLAIM",
  COMPANY_PAID: "EXPENSE",
} as const;

const ruleReference = ({ id, name }: FinanceWorkspaceRule) => ({ id, name });

export function evaluateFinanceWorkspaceRules(
  policy: Pick<FinanceWorkspaceRules, "enabled" | "rules">,
  sample: FinanceRuleSample
): FinanceRulePreview {
  const manual = (
    reason: Exclude<FinanceRulePreview["reason"], "RULE_MATCH">,
    matches: FinanceWorkspaceRule[] = []
  ): FinanceRulePreview => ({
    decision: "MANUAL",
    reason,
    matches: matches.map(ruleReference),
    suggestion: null,
    onApproval: "MANUAL",
    followUps: [],
  });

  const { payer, documentKind, supplierPartyId, category } = sample;
  if (payer === "UNKNOWN" || payer === "DISPUTED" || payer === "MIXED") {
    return manual("PAYER_REQUIRES_REVIEW");
  }
  if (!policy.enabled) {
    return manual("POLICY_PAUSED");
  }
  const matches = policy.rules.filter(
    ({ enabled, condition }) =>
      enabled &&
      condition.documentKind === documentKind &&
      condition.payer === payer &&
      (!condition.supplierPartyId || condition.supplierPartyId === supplierPartyId) &&
      (!condition.category || condition.category === category)
  );
  if (matches.length !== 1) {
    return manual(matches.length === 0 ? "NO_MATCH" : "MULTIPLE_MATCHES", matches);
  }
  const [rule] = matches;
  return {
    decision: "MATCHED",
    reason: "RULE_MATCH",
    matches: [ruleReference(rule)],
    suggestion: { targetKind: targets[payer], category: rule.suggestCategory ?? category ?? null },
    onApproval: rule.onApproval,
    followUps: rule.followUps,
  };
}
