import { describe, expect, it } from "vitest";
import { RecordVendorBillVatReviewInputSchema } from "@corely/contracts";
import { reviewVietnameseInputVat } from "./vendor-bill-vat-review";

const review = RecordVendorBillVatReviewInputSchema.parse({
  expectedVersion: 0,
  expectedBillRevision: "2026-11-18T06:00:00.000Z",
  invoiceEvidenceRef: "Original supplier invoice 2026-011",
  invoiceGrossMinor: 4_500_000,
  inputVatMinor: 450_000,
  supplierDayGrossMinor: 5_000_000,
  deductibleVatMinor: 350_000,
  reason: "Reviewed purchase invoices from this supplier for the same day",
});

describe("Vietnamese supplier VAT evidence", () => {
  it("requires qualifying evidence at the inclusive daily threshold", () => {
    expect(() => reviewVietnameseInputVat(review)).toThrow(/non-cash/);
    expect(reviewVietnameseInputVat({ ...review, nonCashEvidenceRef: "Bank record 58" })).toBe(
      100_000
    );
  });

  it("keeps a review pending until the reviewer can decide", () => {
    expect(reviewVietnameseInputVat({ ...review, deductibleVatMinor: null })).toBeNull();
  });

  it("rejects unsafe evidence amounts and a deduction above input VAT", () => {
    expect(() => reviewVietnameseInputVat({ ...review, deductibleVatMinor: 450_001 })).toThrow(
      /exceed/
    );
    expect(() => reviewVietnameseInputVat({ ...review, supplierDayGrossMinor: 4_499_999 })).toThrow(
      /gross/
    );
  });
});
