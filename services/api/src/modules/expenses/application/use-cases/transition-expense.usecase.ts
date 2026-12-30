import { Injectable } from "@nestjs/common";
import {
  EXPENSE_SUBMISSION_POLICY_REJECTED,
  expenseSubmissionRejection,
  type ExpenseSubmissionRegistration,
} from "@corely/expenses/extensions";
import { ValidationError } from "@corely/kernel";
import { ConflictError, ForbiddenError, NotFoundError } from "@corely/domain";
import type {
  OutboxPort,
  UnitOfWorkPort,
  UseCaseContext,
  TransactionContext,
} from "@corely/kernel";
import type { RoutedExpenseSubmission } from "../routed-expense-submission";
import type { ExpenseRepositoryPort } from "../ports/expense-repository.port";
import type { AuditPort } from "../../../../shared/ports/audit.port";
import { assertCan } from "../../../../shared/policies/assert-can";
import { isFinanceRoutedExpense } from "../../domain/finance-routed-expense";
import { isEmailedExpense } from "../../domain/emailed-expense";
import type { Expense, ExpenseStatus } from "../../domain/expense.entity";

export interface TransitionExpenseInput {
  expenseId: string;
  to: ExpenseStatus;
  reason?: string;
}

@Injectable()
export class TransitionExpenseUseCase {
  constructor(
    private readonly repo: Pick<ExpenseRepositoryPort, "findById" | "update">,
    private readonly audit: AuditPort,
    private readonly outbox: OutboxPort,
    private readonly policies: readonly ExpenseSubmissionRegistration[] = [],
    private readonly routed?: { submission: RoutedExpenseSubmission; work: UnitOfWorkPort }
  ) {}

  async execute(input: TransitionExpenseInput, ctx: UseCaseContext): Promise<void> {
    assertCan(ctx);
    const tenantId = ctx.tenantId;

    if (!tenantId) {
      throw new ForbiddenError("Tenant is required");
    }

    const { workspaceId } = ctx;
    const expense =
      (await this.repo.findById(workspaceId ?? tenantId, input.expenseId)) ??
      (workspaceId && workspaceId !== tenantId
        ? await this.repo.findById(tenantId, input.expenseId)
        : null);
    if (!expense) {
      throw new NotFoundError("Expense not found");
    }

    if (
      isFinanceRoutedExpense(expense.id) &&
      input.to === "SUBMITTED" &&
      expense.status !== "SUBMITTED"
    ) {
      if (!workspaceId || expense.tenantId !== workspaceId || !this.routed) {
        throw new ForbiddenError("The routed expense must be submitted in its workspace");
      }
      const { work } = this.routed;
      await work.withinTransaction((tx) =>
        this.submitRouted(expense.id, { ...ctx, tenantId, workspaceId }, tx, input.reason)
      );
      return;
    }
    await this.transition(expense, input, { ...ctx, tenantId });
  }

  async submitFromReceipt(
    expense: Expense,
    ctx: { tenantId: string; workspaceId: string; userId: string },
    tx: TransactionContext
  ) {
    if (
      expense.tenantId !== ctx.workspaceId ||
      isFinanceRoutedExpense(expense.id) ||
      expense.createdByUserId !== ctx.userId ||
      expense.status !== "DRAFT"
    ) {
      throw new ForbiddenError("Only the workspace claimant can submit this receipt draft");
    }
    await this.transition(expense, { expenseId: expense.id, to: "SUBMITTED" }, ctx, tx);
  }

  async submitRouted(
    id: string,
    ctx: UseCaseContext & { tenantId: string; workspaceId: string },
    tx: TransactionContext,
    reason?: string
  ) {
    if (!isFinanceRoutedExpense(id) || !this.routed) {
      throw new ForbiddenError("Routed expense submission is unavailable");
    }
    await this.routed.submission.run(ctx, id, tx, (expense) =>
      this.transition(expense, { expenseId: id, to: "SUBMITTED", reason }, ctx, tx)
    );
  }

  private async transition(
    expense: Expense,
    input: TransitionExpenseInput,
    ctx: UseCaseContext & { tenantId: string },
    tx?: TransactionContext
  ) {
    const { tenantId, workspaceId } = ctx;
    const txArgs: [] | [TransactionContext] = tx ? [tx] : [];
    if (expense.archivedAt) {
      throw new ConflictError("Cannot transition an archived expense");
    }

    const oldStatus = expense.status;

    // Status transition validation logic
    if (oldStatus === input.to) {
      return; // already in target status
    }

    if (input.to === "SUBMITTED" && workspaceId && expense.tenantId === workspaceId) {
      const rejection = expenseSubmissionRejection(
        this.policies,
        { tenantId, workspaceId },
        { category: expense.category }
      );
      if (rejection) {
        throw new ValidationError(rejection, undefined, EXPENSE_SUBMISSION_POLICY_REJECTED);
      }
    }

    if (isEmailedExpense(expense.id) || isFinanceRoutedExpense(expense.id)) {
      const next: Record<ExpenseStatus, readonly ExpenseStatus[]> = {
        DRAFT: ["SUBMITTED"],
        SUBMITTED: ["APPROVED", "REJECTED"],
        APPROVED: ["PAID"],
        REJECTED: isFinanceRoutedExpense(expense.id) ? ["SUBMITTED"] : [],
        PAID: [],
      };
      if (!next[oldStatus].includes(input.to)) {
        throw new ValidationError("Invalid expense status transition");
      }
    }

    // Typical flow: DRAFT -> SUBMITTED -> APPROVED -> PAID
    // REJECTED can happen from SUBMITTED
    expense.updateStatus(input.to);

    await this.repo.update(expense, ...txArgs);

    await this.audit.log(
      {
        tenantId,
        userId: ctx.userId ?? "system",
        action: "expense.transitioned",
        entityType: "Expense",
        entityId: expense.id,
        metadata: {
          from: oldStatus,
          to: input.to,
          reason: input.reason,
        },
      },
      ...txArgs
    );

    await this.outbox.enqueue(
      {
        tenantId,
        eventType: "expense.status_changed",
        payload: {
          tenantId,
          entityType: "expense",
          entityId: expense.id,
          newStatus: input.to,
          oldStatus,
          ...(tx && workspaceId ? { workspaceId } : {}),
        },
      },
      ...txArgs
    );
  }
}
