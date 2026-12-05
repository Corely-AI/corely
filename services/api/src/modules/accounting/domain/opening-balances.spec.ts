import { describe, expect, it } from "vitest";
import type { PreviewOpeningBalancesInput } from "@corely/contracts";
import { calculateOpeningBalanceTotals } from "./opening-balances";

const lines: PreviewOpeningBalancesInput["lines"] = [
  {
    accountId: "receivables",
    direction: "Debit",
    amountMinor: 2_500_000_001,
    outstandingItem: { kind: "customer", partyId: "pilot-customer", documentRef: "2026-001" },
  },
  { accountId: "equity", direction: "Credit", amountMinor: 2_500_000_001 },
];

describe("opening balance totals", () => {
  it("balances a large receivable in whole đồng", () => {
    expect(calculateOpeningBalanceTotals(lines)).toEqual({
      debitMinor: 2_500_000_001,
      creditMinor: 2_500_000_001,
      outstandingCount: 1,
    });
  });

  it("rejects unbalanced entries and duplicate outstanding references", () => {
    expect(() => calculateOpeningBalanceTotals(lines.slice(0, 1))).toThrow(/balance/);
    expect(() => calculateOpeningBalanceTotals([lines[0], ...lines])).toThrow(/repeated/);
  });
});
