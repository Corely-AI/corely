import type { BudgetVariance } from "@corely/contracts";
import { describe, expect, it, vi } from "vitest";
import { buildBudgetVarianceTool } from "./budget-variance.tool";

const caller = {
  tenantId: "t",
  workspaceId: "w",
  userId: "u",
  explicitWorkspace: true,
  input: { month: "2026-04" },
};

describe("budget variance assistant", () => {
  it("uses current delegated scope and cites authorized results with freshness", async () => {
    const result: BudgetVariance = {
      plan: {
        version: 2,
        effectiveFrom: "2026-04-01",
        plannedCents: 12000,
        categories: ["supplies"],
      },
      remainingCents: 2000,
      warning: "nearLimit",
      utilization: {
        status: "available",
        observedAt: "2026-05-02T10:00:00Z",
        currency: "EUR",
        committedCents: 6000,
        actualCents: 4000,
        excluded: [],
        bills: [
          {
            billId: "one",
            billNumber: "untrusted label",
            category: "supplies",
            billDate: "2026-04-30",
            committedCents: 6000,
            actualCents: 4000,
            payments: [],
          },
        ],
      },
    };
    const execute = vi.fn().mockResolvedValue(result);
    const tool = buildBudgetVarianceTool({ execute }, async () => true);
    const explanation = await tool.execute!(caller);
    expect(execute).toHaveBeenCalledWith(
      "2026-04",
      expect.objectContaining({ tenantId: "t", workspaceId: "w", userId: "u" })
    );
    expect(explanation).toMatchObject({
      plan: { path: "/budgets/2026-04" },
      utilization: {
        observedAt: "2026-05-02T10:00:00Z",
        sources: [{ path: "/purchasing/vendor-bills/one" }],
      },
    });
    expect(JSON.stringify(explanation)).not.toContain("untrusted label");
  });

  it("requires an explicit workspace and does not read when the assistant is disabled", async () => {
    const execute = vi.fn();
    const off = buildBudgetVarianceTool({ execute }, async () => false);
    await expect(off.execute!(caller)).rejects.toMatchObject({ status: 403 });
    const on = buildBudgetVarianceTool({ execute }, async () => true);
    await expect(on.execute!({ ...caller, explicitWorkspace: false })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      on.execute!({ ...caller, input: { month: "2026-04", workspaceId: "other" } })
    ).resolves.toMatchObject({ ok: false });
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports missing coverage without presenting all-excluded spending as zero", async () => {
    const result: BudgetVariance = {
      plan: null,
      remainingCents: null,
      warning: null,
      utilization: {
        status: "available",
        observedAt: "2026-05-02T10:00:00Z",
        currency: "EUR",
        committedCents: 0,
        actualCents: 0,
        bills: [],
        excluded: [{ billId: "usd-bill", reason: "unsupportedCurrency" }],
      },
    };
    const tool = buildBudgetVarianceTool({ execute: async () => result }, async () => true);
    await expect(tool.execute!(caller)).resolves.toMatchObject({
      utilization: {
        coverage: "partial",
        committedCents: null,
        actualCents: null,
        exclusions: ["unsupportedCurrency"],
        sources: [],
      },
    });
  });
});
