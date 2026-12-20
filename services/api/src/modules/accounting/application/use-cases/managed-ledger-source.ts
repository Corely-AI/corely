import type { SourceType } from "@corely/contracts";
import { ForbiddenError, type UseCaseContext } from "@corely/kernel";

export function isRequestCashPosting(entry: { sourceType?: SourceType; sourceRef?: string }) {
  // The legacy cash event creates postings without a request reference.
  return entry.sourceType === "CashEntry" && Boolean(entry.sourceRef);
}

export function managedLedgerSource(sourceType: SourceType | undefined) {
  switch (sourceType) {
    case "Invoice":
    case "Payment":
      return "Invoices";
    case "VendorBill":
    case "BillPayment":
      return "Purchasing";
    default:
      return undefined;
  }
}

export function assertManagedLedgerSource(sourceType: SourceType | undefined, ctx: UseCaseContext) {
  const owner = managedLedgerSource(sourceType);
  if (owner && ctx.metadata?.accountingManagedSource !== owner) {
    throw new ForbiddenError(`This journal entry is managed by ${owner}.`);
  }
}
