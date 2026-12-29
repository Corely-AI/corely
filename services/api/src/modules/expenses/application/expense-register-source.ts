import { Injectable } from "@nestjs/common";
import type {
  RegisterActor,
  RegisterFacts,
  RegisterSourceReader,
} from "../../integrations/public/register-source";
import { GetExpenseUseCase } from "./use-cases/get-expense.usecase";

@Injectable()
export class ExpenseRegisterSource implements RegisterSourceReader {
  readonly kind = "expense";

  constructor(private readonly expenses: GetExpenseUseCase) {}

  async read(actor: RegisterActor, id: string): Promise<RegisterFacts | null> {
    const expense = await this.expenses.execute({ expenseId: id }, actor);
    if (expense.tenantId !== actor.workspaceId || !["APPROVED", "PAID"].includes(expense.status))
      return null;
    return {
      identity: expense.id,
      type: "Receipt",
      category: expense.category ?? "Other",
      reference: expense.id,
      received: expense.createdAt.toISOString().slice(0, 10),
      minor: expense.totalCents,
      scale: 2,
      currency: expense.currency,
      status: expense.status === "PAID" ? "paid" : "approved",
      path: `/expenses/${encodeURIComponent(id)}`,
    };
  }
}
