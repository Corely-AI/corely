import type { PaymentReconciliationLine } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type {
  PaymentBatchActor,
  PaymentReconciliationOwner,
} from "../../../shared/payment-batches/payment-source";
import type { PaymentReconciliationProgress } from "../infrastructure/payment-reconciliation.store";

export const PAYMENT_RECONCILIATION_CREDIT_READER = Symbol("PAYMENT_RECONCILIATION_CREDIT_READER");
export interface PaymentReconciliationCreditReader {
  read(
    actor: PaymentBatchActor,
    billId: string,
    tx?: TransactionContext
  ): Promise<PaymentReconciliationLine["creditVerification"]>;
}

export function reconciliationState(
  owner: PaymentReconciliationOwner,
  progress: PaymentReconciliationProgress,
  scheduledOn: string | null,
  deliveredAt: string | null
): PaymentReconciliationLine["state"] {
  if (owner.closure) {
    return "CLOSED";
  }
  if (owner.reopened) {
    return "REOPENED";
  }
  if (!owner.outstandingMinor && owner.settledMinor > 0) {
    return "SETTLED";
  }
  if (owner.settledMinor > 0) {
    return "PARTIAL";
  }
  if (progress.failureReason) {
    return "FAILED";
  }
  if (progress.initiatedOn) {
    return "INITIATED";
  }
  if (owner.evidence.some(({ reversedAt }) => reversedAt)) {
    return "REVERSED";
  }
  if (scheduledOn) {
    return "SCHEDULED";
  }
  return deliveredAt ? "SENT" : "OPEN";
}
