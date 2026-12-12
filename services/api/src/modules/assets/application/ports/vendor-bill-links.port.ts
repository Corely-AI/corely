import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export interface LinkedVendorBill {
  vendorBillId: string;
  billNumber: string | null;
  billDate: string | null;
}
/** Purchasing owns bills. `null` covers missing, foreign, forbidden and disabled alike. */
export interface VendorBillLinksPort {
  find(
    vendorBillId: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<LinkedVendorBill | null>;
}
export const VENDOR_BILL_LINKS = Symbol("VENDOR_BILL_LINKS");
