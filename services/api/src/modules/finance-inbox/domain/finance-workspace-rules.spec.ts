import type { FinanceRuleSample, FinanceWorkspaceRule } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { evaluateFinanceWorkspaceRules } from "./finance-workspace-rules";

const sample: FinanceRuleSample = {
  documentKind: "CLAIM",
  payer: "PERSONAL_PAID",
  category: "travel",
};
const first: FinanceWorkspaceRule = {
  id: "2bae1647-20dd-40f3-8059-3ac98df5a722",
  name: "Rail claims",
  enabled: true,
  condition: { ...sample, payer: "PERSONAL_PAID" },
  suggestCategory: "rail",
  onApproval: "PREPARE_DRAFT",
  followUps: ["SETTLEMENT"],
};
const second: FinanceWorkspaceRule = {
  ...first,
  id: "93be75c2-3af8-4a47-bdd1-90dd6dea437a",
  name: "Conference claims",
  suggestCategory: "education",
  onApproval: "REQUEST_ELIGIBLE",
};

describe("bounded finance workspace rules", () => {
  it("evaluates identical facts against each workspace's own settings", () => {
    expect(evaluateFinanceWorkspaceRules({ enabled: true, rules: [first] }, sample)).toMatchObject({
      decision: "MATCHED",
      matches: [{ id: first.id, name: first.name }],
      suggestion: { targetKind: "CLAIM", category: "rail" },
      onApproval: "PREPARE_DRAFT",
    });
    expect(evaluateFinanceWorkspaceRules({ enabled: true, rules: [second] }, sample)).toMatchObject(
      {
        decision: "MATCHED",
        matches: [{ id: second.id, name: second.name }],
        suggestion: { targetKind: "CLAIM", category: "education" },
        onApproval: "REQUEST_ELIGIBLE",
      }
    );
  });

  it("sends conflicting decisions and unclear payers to manual review", () => {
    const policy = { enabled: true, rules: [first, second] };
    expect(evaluateFinanceWorkspaceRules(policy, sample)).toMatchObject({
      decision: "MANUAL",
      reason: "MULTIPLE_MATCHES",
      matches: [{ id: first.id }, { id: second.id }],
      suggestion: null,
      onApproval: "MANUAL",
    });
    for (const payer of ["UNKNOWN", "DISPUTED", "MIXED"] as const) {
      expect(evaluateFinanceWorkspaceRules(policy, { ...sample, payer })).toMatchObject({
        reason: "PAYER_REQUIRES_REVIEW",
        followUps: [],
      });
    }
  });

  it("applies independent pause controls and exact supplier predicates", () => {
    expect(evaluateFinanceWorkspaceRules({ enabled: false, rules: [first] }, sample).reason).toBe(
      "POLICY_PAUSED"
    );
    expect(
      evaluateFinanceWorkspaceRules(
        { enabled: true, rules: [{ ...first, enabled: false }] },
        sample
      ).reason
    ).toBe("NO_MATCH");
    const bill = {
      ...first,
      condition: {
        documentKind: "VENDOR_BILL",
        payer: "SUPPLIER_UNPAID",
        supplierPartyId: "supplier-1",
      },
    } as const;
    const policy = { enabled: true, rules: [bill] };
    expect(
      evaluateFinanceWorkspaceRules(policy, { ...bill.condition, supplierPartyId: "supplier-2" })
        .reason
    ).toBe("NO_MATCH");
    expect(evaluateFinanceWorkspaceRules(policy, bill.condition).suggestion?.targetKind).toBe(
      "VENDOR_BILL"
    );
  });
});
