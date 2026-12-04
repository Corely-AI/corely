import type { RecordVendorBillVatReviewInput } from "@corely/contracts";
import { ValidationError } from "@corely/kernel";

const NON_CASH_EVIDENCE_THRESHOLD_VND = 5_000_000;

export function reviewVietnameseInputVat(input: RecordVendorBillVatReviewInput): number | null {
  if (
    input.inputVatMinor > input.invoiceGrossMinor ||
    input.supplierDayGrossMinor < input.invoiceGrossMinor
  ) {
    throw new ValidationError(
      "VAT and the supplier's daily total must agree with the invoice gross."
    );
  }
  if (input.deductibleVatMinor === null) {
    return null;
  }
  if (input.deductibleVatMinor > input.inputVatMinor) {
    throw new ValidationError("Deductible VAT cannot exceed the supplier invoice's input VAT.");
  }
  if (
    input.deductibleVatMinor > 0 &&
    input.supplierDayGrossMinor >= NON_CASH_EVIDENCE_THRESHOLD_VND &&
    !input.nonCashEvidenceRef
  ) {
    throw new ValidationError("Record qualifying non-cash payment evidence for this deduction.");
  }
  return input.inputVatMinor - input.deductibleVatMinor;
}
