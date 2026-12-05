import { invoiceLineNetCents, MAX_POSTED_MONEY_AMOUNT } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { validateInvoiceCurrency, validateInvoiceLineAmounts } from "./invoice-money";

describe("invoice money", () => {
  it("accepts VND and existing two-decimal currencies", () => {
    expect(() => validateInvoiceCurrency("VND")).not.toThrow();
    expect(() => validateInvoiceCurrency("EUR")).not.toThrow();
    expect(() => validateInvoiceCurrency("JPY")).toThrow("two-decimal");
  });

  it("rounds positive fractional quantities to the nearest minor unit, rounding half up", () => {
    expect(invoiceLineNetCents(0.5, 24_689)).toBe(12_345);
    expect(invoiceLineNetCents(0.5, 3)).toBe(2);
  });

  it("rejects fractional VND amounts and totals outside the exact integer range", () => {
    expect(() => validateInvoiceLineAmounts([{ qty: 1, unitPriceCents: 1.5 }], "VND")).toThrow();
    expect(() =>
      validateInvoiceLineAmounts([{ qty: 2, unitPriceCents: MAX_POSTED_MONEY_AMOUNT }], "VND")
    ).toThrow("subtotal");
    expect(() =>
      validateInvoiceLineAmounts(
        [
          { qty: 1, unitPriceCents: MAX_POSTED_MONEY_AMOUNT },
          { qty: 1, unitPriceCents: 1 },
        ],
        "VND"
      )
    ).toThrow("subtotal");
  });

  it("preserves the existing EUR amount limit and accepts larger VND amounts", () => {
    const lines = [{ qty: 1, unitPriceCents: 2_500_000_001 }];
    expect(() => validateInvoiceLineAmounts(lines, "EUR")).toThrow();
    expect(() => validateInvoiceLineAmounts(lines, "VND")).not.toThrow();
  });
});
