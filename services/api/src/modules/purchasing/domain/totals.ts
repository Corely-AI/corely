import { ValidationError } from "@corely/kernel";
import type {
  VendorBillLineItem,
  VendorBillTotals,
  PurchaseOrderTotals,
  BillPayment,
} from "./purchasing.types";
import { activeBillPayments } from "./purchasing.types";

type LineItemAmount = {
  quantity: number;
  unitCostCents: number;
};

export const calculatePurchaseOrderTotals = (lineItems: LineItemAmount[]): PurchaseOrderTotals => {
  const subtotalCents = lineItems.reduce(
    (sum, item) => sum + item.quantity * item.unitCostCents,
    0
  );
  const taxCents = 0;
  const totalCents = Math.max(subtotalCents + taxCents, 0);
  return { subtotalCents, taxCents, totalCents };
};

export const calculateVendorBillTotals = (
  lineItems: VendorBillLineItem[],
  payments: BillPayment[],
  amountScale?: 0 | null
): VendorBillTotals => {
  if (
    amountScale === 0 &&
    lineItems.some(
      ({ quantity, unitCostCents }) =>
        !Number.isSafeInteger(quantity) ||
        quantity <= 0 ||
        !Number.isSafeInteger(unitCostCents) ||
        unitCostCents < 0
    )
  ) {
    throw new ValidationError("VND supplier lines require whole quantities and whole-đồng prices.");
  }
  const base = calculatePurchaseOrderTotals(lineItems);
  const paidCents = activeBillPayments(payments).reduce(
    (sum, payment) => sum + payment.amountCents,
    0
  );
  if (
    amountScale === 0 &&
    (!Number.isSafeInteger(base.totalCents) || !Number.isSafeInteger(paidCents))
  ) {
    throw new ValidationError("The VND supplier total exceeds the supported whole-đồng range.");
  }
  const dueCents = Math.max(base.totalCents - paidCents, 0);
  return { ...base, paidCents, dueCents };
};
