import type { BudgetUtilization, BudgetVersion } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { calculateBudgetVariance } from "./budget-variance";

const published: BudgetVersion = {
  month: "2026-04",
  version: 2,
  status: "published",
  currency: "EUR",
  actorId: "planner",
  recordedAt: "2026-04-04T10:00:00Z",
  reason: "Approved",
  effectiveFrom: "2026-04-04",
  allocations: [{ category: "Supplies", dimension: "workspace", amountCents: 12000 }],
};
const full: Extract<BudgetUtilization, { status: "available" }> = {
  status: "available",
  currency: "EUR",
  observedAt: "2026-05-04T10:00:00Z",
  actualCents: 4000,
  committedCents: 6000,
  bills: [],
  excluded: [],
};

describe("advisory budget variance", () => {
  it("uses the publication effective on the comparison date and produces one stable warning", () => {
    const later = { ...published, version: 4, effectiveFrom: "2026-04-20" };
    const draft: BudgetVersion = { ...published, version: 5, status: "draft", effectiveFrom: null };
    const versions = [draft, later, published];
    const current = calculateBudgetVariance(versions, full, "2026-04-15");
    expect(current).toMatchObject({
      plan: { version: 2 },
      remainingCents: 2000,
      warning: "nearLimit",
    });
    expect(calculateBudgetVariance(versions, full, "2026-04-15")).toEqual(current);
    expect(
      calculateBudgetVariance(versions, { ...full, actualCents: 7000 }, "2026-04-20")
    ).toMatchObject({ plan: { version: 4 }, remainingCents: -1000, warning: "overLimit" });
    expect(calculateBudgetVariance(versions, full, "2026-04-03")).toMatchObject({
      plan: null,
      remainingCents: null,
      warning: null,
    });
  });

  it("does not compute a variance on unavailable or partial spend", () => {
    const partial = {
      ...full,
      excluded: [{ billId: "usd-bill", reason: "unsupportedCurrency" as const }],
    };
    for (const spend of [partial, { status: "unavailable", reason: "sourceAccess" } as const]) {
      expect(calculateBudgetVariance([published], spend, "2026-04-15")).toMatchObject({
        plan: { version: 2 },
        utilization: spend,
        remainingCents: null,
        warning: null,
      });
    }
  });
});
