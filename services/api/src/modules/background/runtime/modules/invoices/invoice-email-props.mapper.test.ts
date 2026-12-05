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

  it("keeps a legacy VND email on the two-decimal basis after a wide price write", () => {
    const invoice = {
      currency: "VND",
      documentAmountScale: null,
      lines: [
        {
          qty: 1,
          unitPriceCents: 3_000_000_000,
          unitPriceMinor: 3_000_000_000,
          description: "Consulting",
        },
      ],
    };
    const props = mapToInvoiceEmailProps({ invoice, companyName: "Fixture", locale: "en-US" });
    expect(props.totalAmount).toBe("₫30,000,000.00");
    expect(props.lines[0].unitPrice).toBe("₫30,000,000.00");
  });
});
