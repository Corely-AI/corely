import type { TransactionContext } from "@corely/kernel";
import type { BillPayment } from "../../domain/purchasing.types";

export interface BillPaymentRepositoryPort {
  findById(tenantId: string, paymentId: string): Promise<BillPayment | null>;
  listByBill(tenantId: string, vendorBillId: string): Promise<BillPayment[]>;
  create(tenantId: string, payment: BillPayment, tx?: TransactionContext): Promise<void>;
  /** Records the reversal fields of a payment; the amount and journal stay unchanged. */
  markReversed(tenantId: string, payment: BillPayment, tx?: TransactionContext): Promise<void>;
}

export const BILL_PAYMENT_REPO = "purchasing/bill-payment-repository";
