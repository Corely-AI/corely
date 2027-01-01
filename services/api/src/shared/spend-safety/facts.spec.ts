import { describe, expect, it } from "vitest";
import { duplicateSpendReason, type SpendFacts } from "./facts";

const bill: SpendFacts = {
  source: { kind: "BILL", id: "bill" },
  basis: null,
  partyId: null,
  partyName: "Example Supplies GmbH",
  invoiceNumber: "INV-001",
  date: "2026-02-28",
  amount: 150,
  currency: "VND",
  scale: 0,
  hashes: ["same-file"],
  reasons: [],
};
const claim: SpendFacts = {
  ...bill,
  source: { kind: "CLAIM", id: "claim" },
  partyName: "Example Supplies",
  invoiceNumber: null,
  date: "2026-03-01",
  amount: 15000,
  scale: 2,
  hashes: ["other-file"],
};

describe("deterministic spend comparison", () => {
  it("recognizes exact document reuse across owners independently of text or currency", () => {
    expect(
      duplicateSpendReason(bill, {
        ...claim,
        hashes: bill.hashes,
        partyName: "Other",
        currency: "USD",
      })
    ).toBe("SAME_DOCUMENT");
    expect(duplicateSpendReason(bill, bill)).toBeNull();
  });

  it("finds re-encoded evidence using merchant, nearby date and precise scaled money", () => {
    expect(duplicateSpendReason(bill, claim)).toBe("POSSIBLE_DUPLICATE");
    expect(duplicateSpendReason(bill, { ...claim, amount: 15001 })).toBeNull();
    expect(duplicateSpendReason(bill, { ...claim, currency: "USD" })).toBeNull();
    expect(duplicateSpendReason(bill, { ...claim, partyName: "Different Supplies" })).toBeNull();
    expect(duplicateSpendReason(bill, { ...claim, date: "2026-03-28" })).toBeNull();
  });

  it("compares zero and three-decimal currencies without rounding", () => {
    expect(
      duplicateSpendReason(
        { ...bill, currency: "JPY" },
        { ...claim, currency: "JPY", scale: 0, amount: 150 }
      )
    ).toBe("POSSIBLE_DUPLICATE");
    expect(
      duplicateSpendReason(
        { ...bill, currency: "KWD", scale: 2, amount: 150 },
        { ...claim, currency: "KWD", scale: 3, amount: 1500 }
      )
    ).toBe("POSSIBLE_DUPLICATE");
    expect(
      duplicateSpendReason(
        { ...bill, currency: "KWD", scale: 2, amount: 150 },
        { ...claim, currency: "KWD", scale: 3, amount: 1501 }
      )
    ).toBeNull();
  });

  it("compares normalized invoice references for the same supplier", () => {
    expect(
      duplicateSpendReason(bill, {
        ...claim,
        invoiceNumber: " inv 001 ",
        date: "2026-05-01",
      })
    ).toBe("POSSIBLE_DUPLICATE");
  });
});
