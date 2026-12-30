import {
  ExpenseClaimCurrencySchema,
  ExpenseMealParticipantsRequiredCode,
  isExpenseMealCategory,
} from "@corely/contracts";
import { ConflictError, ValidationError, type TransactionContext } from "@corely/kernel";
import type { FinanceOriginalScope, FinanceOriginalsPort } from "../../documents/public";
import type { SpendSafetyService } from "../../spend-safety/public";
import { Expense } from "../domain/expense.entity";
import type { ReceiptSpendSafetyReader } from "../infrastructure/adapters/receipt-spend-safety.reader";
import type { ExpenseClaimRepository } from "./claims/claim-repository.port";
import type { ExpenseReceiptDraftStore } from "./expense-receipt-draft-store";
import type { ExpenseRepositoryPort } from "./ports/expense-repository.port";

export class RoutedExpenseSubmission {
  constructor(
    private readonly expenses: ExpenseRepositoryPort,
    private readonly originals: FinanceOriginalsPort,
    private readonly receipts: ExpenseReceiptDraftStore,
    private readonly claims: ExpenseClaimRepository,
    private readonly receiptFacts: ReceiptSpendSafetyReader,
    private readonly safety: SpendSafetyService
  ) {}

  async run(
    scope: FinanceOriginalScope,
    id: string,
    tx: TransactionContext,
    transition: (expense: Expense) => Promise<void>
  ) {
    const source = await this.originals.sourceForTarget(scope, { kind: "EXPENSE", id }, tx);
    if (!source) {
      throw new ConflictError("The routed expense original is no longer available");
    }
    // Routing and native receipt submission lock the receipt before the expense.
    const receipt =
      source.kind === "RECEIPT_DRAFT" && (await this.receipts.lock(scope, source.id, tx));
    if (
      source.kind === "RECEIPT_DRAFT" &&
      (!receipt || (receipt.submittedExpenseId && receipt.submittedExpenseId !== id))
    ) {
      throw new ConflictError(
        "The original was already used for a different expense or is unavailable"
      );
    }
    const active = await this.expenses.getDraftSnapshot(scope.workspaceId, id, tx, true);
    const expense = active && (await this.expenses.findById(scope.workspaceId, id, undefined, tx));
    if (!expense) {
      throw new ConflictError("The company expense changed. Reload this record.");
    }
    if (!ExpenseClaimCurrencySchema.safeParse(expense.currency).success) {
      throw new ValidationError("Choose a supported currency");
    }
    if (
      isExpenseMealCategory(expense.category) &&
      !Expense.extractDeductibilityMeta(expense.custom)?.participants?.trim() &&
      (await this.claims.settings(scope, tx))?.requireMealParticipants
    ) {
      throw new ValidationError(
        "Add the meal participants required by this workspace",
        undefined,
        ExpenseMealParticipantsRequiredCode
      );
    }
    if (!receipt) {
      await this.safety.assertClear({ kind: "BILL", id: source.id }, scope, tx);
      await transition(expense);
      return;
    }

    const acceptedReceipt = {
      ...receipt,
      merchant: expense.merchant,
      expenseDate: expense.issuedAt.toISOString().slice(0, 10),
      amountCents: expense.totalCents,
      amountScale: 2,
      currency: expense.currency,
      category: expense.category,
      submittedExpenseId: id,
      spendReviewRequested: false,
    };
    const facts = await this.receiptFacts.forSubmission(scope, acceptedReceipt, tx);
    await this.safety.assertClear(facts.source, scope, tx, facts);
    await transition(expense);
    await this.receipts.save(scope, acceptedReceipt, tx);
  }
}
