import { randomUUID } from "node:crypto";
import { ConflictError, ForbiddenError, ValidationError, parseLocalDate } from "@corely/kernel";
import type {
  AuditPort,
  ClockPort,
  OutboxPort,
  TransactionContext,
  UnitOfWorkPort,
} from "@corely/kernel";
import type { FinanceDocumentTarget } from "@corely/contracts";
import type { FinanceOriginalsPort } from "../../documents/public";
import {
  emptyRoutingFields,
  routingMinorUnits,
  routingOwnerAmount,
  type FinanceRoutingActor,
  type FinanceRoutingEvidence,
  type FinanceRoutingFields,
  type FinanceRoutingSubmitOwner,
  type FinanceRoutingTargetOwner,
} from "../../../shared/finance-inbox/finance-document-owner";
import {
  FINANCE_ROUTED_EXPENSE_PREFIX,
  isFinanceRoutedExpense,
} from "../domain/finance-routed-expense";
import type { ExpenseRepositoryPort } from "./ports/expense-repository.port";
import type { TransitionExpenseUseCase } from "./use-cases/transition-expense.usecase";
import type { CreateExpenseUseCase } from "./use-cases/create-expense.usecase";

export class CompanyExpenseDocumentRouting
  implements FinanceRoutingTargetOwner, FinanceRoutingSubmitOwner
{
  constructor(
    private readonly repo: ExpenseRepositoryPort,
    private readonly createExpense: CreateExpenseUseCase,
    private readonly originals: FinanceOriginalsPort,
    private readonly audit: AuditPort,
    private readonly clock: ClockPort,
    private readonly transition: TransitionExpenseUseCase,
    private readonly work: UnitOfWorkPort,
    private readonly outbox: OutboxPort
  ) {}

  async canCreate(actor: FinanceRoutingActor) {
    return actor.canReadExpenses && actor.canWriteExpenses;
  }

  async readTarget(actor: FinanceRoutingActor, id: string, tx?: TransactionContext) {
    if (!actor.canReadExpenses) {
      throw new ForbiddenError("Expense read permission required");
    }
    if (!isFinanceRoutedExpense(id)) {
      return null;
    }
    const snapshot = await this.repo.getDraftSnapshot(actor.workspaceId, id, tx);
    const expense = await this.repo.findById(actor.workspaceId, id, { includeArchived: true }, tx);
    if (!expense) {
      return null;
    }
    return {
      revision: snapshot?.revision ?? JSON.stringify([expense.status, expense.archivedAt]),
      editable: Boolean(snapshot && expense.status === "DRAFT" && !expense.archivedAt),
      canConfirm: actor.canWriteExpenses,
      fields: {
        ...emptyRoutingFields,
        merchant: expense.merchant,
        expenseDate: expense.issuedAt.toISOString().slice(0, 10),
        amountCents: routingMinorUnits(expense.totalCents, expense.currency, 2),
        currency: expense.currency,
        category: expense.category,
      },
    };
  }

  async create(
    actor: FinanceRoutingActor,
    { merchant, expenseDate, amountCents, currency, category, details }: FinanceRoutingFields,
    evidence: FinanceRoutingEvidence,
    tx: TransactionContext
  ): Promise<FinanceDocumentTarget> {
    if (!(await this.canCreate(actor))) {
      throw new ForbiddenError("Expense write permission required");
    }
    if (!merchant || !expenseDate || !amountCents || !currency) {
      throw new ValidationError("Enter merchant, date, amount and currency for company expenses");
    }
    const id = FINANCE_ROUTED_EXPENSE_PREFIX + randomUUID();
    await this.createExpense.createFromFinanceDocument(
      {
        id,
        merchant,
        issuedAt: new Date(parseLocalDate(expenseDate) + "T00:00:00.000Z"),
        amountCents: routingOwnerAmount(amountCents, currency, 2),
        currency,
        category: category ?? undefined,
        financePurpose: details?.businessPurpose,
        meal: details?.meal,
      },
      actor,
      tx
    );
    await this.originals.link(actor, evidence.source, { kind: "EXPENSE", id }, tx);
    return { kind: "EXPENSE", id };
  }

  async submit(actor: FinanceRoutingActor, id: string, revision: string) {
    await this.work.withinTransaction(async (tx) => {
      const current = await this.readTarget(actor, id, tx);
      if (!current?.editable || !current.canConfirm || revision !== current.revision) {
        throw new ConflictError("The company expense changed. Preview the document again.");
      }
      const expense = await this.repo.findById(actor.workspaceId, id, undefined, tx);
      if (!expense) {
        throw new ConflictError("The company expense is no longer available");
      }
      await this.transition.submitFromReceipt(expense, actor, tx);
    });
  }

  async retire(actor: FinanceRoutingActor, id: string, tx: TransactionContext) {
    const record = await this.readTarget(actor, id, tx);
    if (!record?.editable || !record.canConfirm) {
      throw new ConflictError("Open the company expense for corrections");
    }
    const expense = await this.repo.findById(actor.workspaceId, id, undefined, tx);
    if (!expense) {
      throw new ConflictError("The company expense changed");
    }
    expense.archive(this.clock.now(), actor.userId);
    await this.repo.update(expense, tx);
    await this.outbox.enqueue(
      {
        tenantId: expense.tenantId,
        eventType: "platform.entity.deleted",
        payload: { tenantId: expense.tenantId, entityType: "expense", entityId: expense.id },
      },
      tx
    );
    await this.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: "expense.archived",
        entityType: "Expense",
        entityId: id,
        metadata: { workspaceId: actor.workspaceId, reason: "Finance document rerouted" },
      },
      tx
    );
  }
}
