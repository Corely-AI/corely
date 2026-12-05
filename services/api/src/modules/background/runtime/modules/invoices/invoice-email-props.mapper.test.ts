import { describe, expect, it } from "vitest";
import { mapToInvoiceEmailProps } from "./invoice-email-props.mapper";

describe("invoice email amounts", () => {
  it.each([
    { currency: "VND", documentAmountScale: null, unitPrice: "₫50.00", total: "₫65.00" },
    { currency: "VND", documentAmountScale: 0, unitPrice: "₫5,000", total: "₫6,500" },
    { currency: "EUR", documentAmountScale: null, unitPrice: "€50.00", total: "€65.00" },
  ])(
    "preserves the stored scale and locked total",
    ({ currency, documentAmountScale, unitPrice, total }) => {
      const props = mapToInvoiceEmailProps({
        invoice: {
          currency,
          documentAmountScale,
          lines: [{ qty: 1, unitPriceCents: 5000, description: "Consulting" }],
          taxSnapshot: { taxTotalAmountCents: 500, totalAmountCents: 6500 },
        },
        companyName: "Fixture",
        locale: "en-US",
      });
      expect(props.totalAmount).toBe(total);
      expect(props.lines).toEqual([
        { description: "Consulting", quantity: 1, unitPrice, amount: unitPrice },
      ]);
    }
  );
});
