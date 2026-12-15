import { describe, expect, it } from "vitest";
import { draftBudget, publishBudget } from "./budget-plan";

const ctx = {
  month: "2026-04",
  actorId: "planner",
  recordedAt: "2026-04-01T10:00:00Z",
  current: null,
  published: null,
};
const allocation = { category: "Supplies", dimension: "workspace" as const, amountCents: 4900 };

describe("budget versions", () => {
  it("rejects normalized duplicate and overlapping category allocations", () => {
    for (const duplicate of [
      { ...allocation, category: "supplies" },
      { ...allocation, dimension: "team" as const, target: "Support" },
    ]) {
      expect(() =>
        draftBudget(
          { expectedVersion: 0, reason: "Draft", allocations: [allocation, duplicate] },
          ctx
        )
      ).toThrow("unique targets");
    }
  });

  it("retains the original draft and enforces publication dates", () => {
    const draft = draftBudget(
      { expectedVersion: 0, reason: "Draft", allocations: [allocation] },
      ctx
    );
    const published = publishBudget(
      { expectedVersion: 1, effectiveFrom: "2026-04-10", reason: "Review" },
      { ...ctx, current: draft }
    );
    expect(draft).toMatchObject({ status: "draft", effectiveFrom: null, version: 1 });
    expect(published).toMatchObject({
      status: "published",
      effectiveFrom: "2026-04-10",
      version: 2,
    });
    const amendment = draftBudget(
      { expectedVersion: 2, reason: "Update", allocations: [allocation] },
      { ...ctx, current: published, published }
    );
    expect(() =>
      publishBudget(
        { expectedVersion: 3, effectiveFrom: "2026-04-09", reason: "Earlier" },
        { ...ctx, current: amendment, published }
      )
    ).toThrow("effective date");
  });
});
