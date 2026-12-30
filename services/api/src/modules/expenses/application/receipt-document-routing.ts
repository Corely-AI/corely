import { createHash } from "node:crypto";
import type { ExtKvPort } from "@corely/data";
import { expenseReceiptAmountScale } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { ForbiddenError, NotFoundError } from "@corely/kernel";
import {
  FinanceRoutingJournal,
  routingMinorUnits,
  type FinanceRoutingActor,
  type FinanceRoutingSourceOwner,
} from "../../../shared/finance-inbox/finance-document-owner";
import type { ExpenseReceiptDraftStore } from "./expense-receipt-draft-store";

export class ReceiptDocumentRouting implements FinanceRoutingSourceOwner {
  readonly journal: FinanceRoutingJournal;

  constructor(
    private readonly drafts: ExpenseReceiptDraftStore,
    kv: ExtKvPort
  ) {
    this.journal = new FinanceRoutingJournal(kv, "expenses");
  }

  async readSource(actor: FinanceRoutingActor, id: string, tx?: TransactionContext) {
    if (!actor.canReadExpenses) {
      throw new ForbiddenError("Expense read permission required");
    }
    const draft = tx ? await this.drafts.lock(actor, id, tx) : await this.drafts.find(actor, id);
    if (
      !draft ||
      (draft.claimantUserId !== actor.userId &&
        !(actor.canReviewReceipts && (!draft.claimantUserId || draft.submittedExpenseId)))
    ) {
      throw new NotFoundError("Receipt original not found");
    }
    return {
      revision: createHash("sha256").update(JSON.stringify(draft)).digest("hex"),
      editable: !draft.submittedExpenseId,
      canConfirm: actor.canWriteExpenses,
      claimantUserId: draft.claimantUserId,
      submittedExpenseId: draft.submittedExpenseId,
      fields: {
        merchant: draft.merchant,
        expenseDate: draft.expenseDate,
        amountCents: routingMinorUnits(
          draft.amountCents,
          draft.currency,
          expenseReceiptAmountScale(draft)
        ),
        currency: draft.currency,
        category: draft.category,
        supplierPartyId: null,
      },
    };
  }
}
