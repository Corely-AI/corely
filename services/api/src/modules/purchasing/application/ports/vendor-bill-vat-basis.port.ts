import type { TransactionContext } from "@corely/kernel";

export type BillVatScope = { tenantId: string; workspaceId: string; billId: string };

export type BillVatBasis = {
  currency: string | null;
  amountScale: number | null;
  supplierPartyId: string | null;
  billNumber: string | null;
  billDate: Date | null;
  grossMinor: number;
  lines: Array<{
    description: string;
    quantity: number;
    unitCostMinor: number;
    category: string | null;
    glAccountId: string | null;
    taxCode: string | null;
  }>;
  updatedAt: Date;
  status: string;
};

export interface VendorBillVatBasisPort {
  read(scope: BillVatScope, tx?: TransactionContext): Promise<BillVatBasis | null>;
  withBill<T>(
    scope: BillVatScope,
    work: (basis: BillVatBasis | null, tx: TransactionContext) => Promise<T>
  ): Promise<T>;
}

export const VENDOR_BILL_VAT_BASIS = "purchasing/vendor-bill-vat-basis";
