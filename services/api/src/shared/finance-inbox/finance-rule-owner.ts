import {
  FinanceRuleOwnerEventType,
  type FinanceRuleOwnerEvent,
  type FinanceRuleSample,
} from "@corely/contracts";
import type { OutboxPort, TransactionContext } from "@corely/kernel";

/** A scoped owner snapshot used by native rule execution. It carries no amount or payment details. */
export type FinanceRuleOwnerFacts = {
  sample: FinanceRuleSample;
  revision: string;
  settled: boolean;
  hasPendingReview: boolean;
  reviewerUserId?: string | null;
};

export function publishFinanceRuleOwnerEvent(
  outbox: OutboxPort,
  tenantId: string,
  payload: FinanceRuleOwnerEvent,
  tx: TransactionContext
) {
  return outbox.enqueue({ tenantId, eventType: FinanceRuleOwnerEventType, payload }, tx);
}
