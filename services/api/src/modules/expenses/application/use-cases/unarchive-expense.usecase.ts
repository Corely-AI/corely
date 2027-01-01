import { ConflictError } from "@corely/kernel";
import { isFinanceRoutedExpense } from "../../domain/finance-routed-expense";
import { Injectable } from "@nestjs/common";
import { ForbiddenError, NotFoundError } from "@corely/domain";
import type { UseCaseContext } from "@corely/kernel";
import type { ExpenseRepositoryPort } from "../ports/expense-repository.port";
import type { AuditPort } from "../../../../shared/ports/audit.port";
import { assertCan } from "../../../../shared/policies/assert-can";

export interface UnarchiveExpenseInput {
  expenseId: string;
}

@Injectable()
export class UnarchiveExpenseUseCase {
  constructor(
    private readonly repo: ExpenseRepositoryPort,
    private readonly audit: AuditPort
  ) {}

  async execute(input: UnarchiveExpenseInput, ctx: UseCaseContext): Promise<void> {
    assertCan(ctx);
    const tenantId = ctx.tenantId;
    if (!tenantId) {
      throw new ForbiddenError("Tenant is required");
    }
    const routed = isFinanceRoutedExpense(input.expenseId);
    const expense = await this.repo.findById(
      routed ? (ctx.workspaceId ?? tenantId) : tenantId,
      input.expenseId,
      { includeArchived: true }
    );
    if (!expense) {
      throw new NotFoundError("Expense not found");
    }
    if (!expense.archivedAt) {
      return;
    }
    if (routed) {
      throw new ConflictError("Reclassify the source document in the Finance Inbox");
    }
    expense.unarchive();
    await this.repo.update(expense);
    await this.audit.log({
      tenantId,
      userId: ctx.userId ?? "system",
      action: "expense.unarchived",
      entityType: "Expense",
      entityId: expense.id,
      metadata: {},
    });
  }
}
