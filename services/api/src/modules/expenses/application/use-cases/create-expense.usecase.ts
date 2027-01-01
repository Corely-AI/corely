import { ValidationFailedError } from "@corely/domain";
import type { OutboxPort, UseCaseContext, TransactionContext } from "@corely/kernel";
import type { AuditPort } from "../../../../shared/ports/audit.port";
import type { IdempotencyStoragePort } from "../../../../shared/ports/idempotency-storage.port";
import type { IdGeneratorPort } from "../../../../shared/ports/id-generator.port";
import type { ClockPort } from "../../../../shared/ports/clock.port";
import {
  type CustomFieldDefinitionPort,
  type CustomFieldIndexPort,
  buildCustomFieldIndexes,
  validateAndNormalizeCustomValues,
} from "@corely/domain";
import type { EntityDimensionAssignment, ExpenseDeductibilityMeta } from "@corely/contracts";
import { Expense } from "../../domain/expense.entity";
import type { ExpenseRepositoryPort } from "../ports/expense-repository.port";
import { Inject } from "@nestjs/common";
import type { GiftThresholdQueryPort } from "../ports/gift-threshold-query.port";
import { GIFT_THRESHOLD_QUERY_PORT } from "../ports/gift-threshold-query.port";
import { computeDeDeductibility } from "../../domain/de-deductibility.service";

import type { SourceTaxSnapshotWriter } from "../../../tax/public";
import type {
  CustomFieldsWritePort,
  DimensionsWritePort,
} from "../../../platform-custom-attributes/application/ports/custom-attributes.ports";

export interface CreateExpenseInput {
  tenantId: string;
  merchant: string;
  totalCents: number;
  taxAmountCents?: number | null;
  currency: string;
  category?: string | null;
  issuedAt: Date;
  createdByUserId?: string;
  custom?: Record<string, unknown>;
  customFieldValues?: Record<string, unknown>;
  dimensionAssignments?: EntityDimensionAssignment[];
  idempotencyKey: string;
  initialStatusOverride?: "DRAFT" | "APPROVED";
  /** DE extra fields (participants, recipient, etc.) – stored embedded in custom.deductibilityMeta */
  deductibilityMeta?: ExpenseDeductibilityMeta | null;
}

export class CreateExpenseUseCase {
  private readonly actionKey = "expenses.create";

  constructor(
    private readonly expenseRepo: ExpenseRepositoryPort,
    private readonly outbox: OutboxPort,
    private readonly audit: AuditPort,
    private readonly idempotency: IdempotencyStoragePort,
    private readonly idGenerator: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly customFieldDefinitions: CustomFieldDefinitionPort,
    private readonly customFieldIndexes: CustomFieldIndexPort,
    private readonly dimensionsWritePort: DimensionsWritePort,
    private readonly customFieldsWritePort: CustomFieldsWritePort,
    private readonly snapshots: SourceTaxSnapshotWriter,
    @Inject(GIFT_THRESHOLD_QUERY_PORT)
    private readonly giftThresholdQuery: GiftThresholdQueryPort
  ) {}

  async execute(input: CreateExpenseInput, ctx: UseCaseContext): Promise<Expense> {
    if (!input.tenantId) {
      throw new ValidationFailedError("tenantId is required", [
        { message: "tenantId is required", members: ["tenantId"] },
      ]);
    }

    const cached = await this.idempotency.get(this.actionKey, input.tenantId, input.idempotencyKey);
    if (cached) {
      const body = cached.body as any;
      return new Expense(
        body.id,
        body.tenantId,
        body.status,
        body.merchant,
        body.totalCents,
        body.taxAmountCents ?? null,
        body.currency,
        body.category ?? null,
        new Date(body.issuedAt),
        body.createdByUserId,
        new Date(body.createdAt),
        body.archivedAt ? new Date(body.archivedAt) : null,
        body.archivedByUserId ?? null,
        (body.custom ?? null) as Record<string, unknown> | null
      );
    }

    // Allow specific flows (e.g., copilot draft creation) to force initial status.
    const initialStatus = input.initialStatusOverride ?? "DRAFT";

    const definitions = await this.customFieldDefinitions.listActiveByEntityType(
      input.tenantId,
      "expense"
    );
    const normalizedCustom = validateAndNormalizeCustomValues(
      definitions,
      input.customFieldValues ?? input.custom
    );

    const expense = new Expense(
      this.idGenerator.newId(),
      input.tenantId,
      initialStatus,
      input.merchant,
      input.totalCents,
      input.taxAmountCents ?? null,
      input.currency,
      input.category ?? null,
      input.issuedAt,
      input.createdByUserId ?? ctx.userId ?? "system",
      this.clock.now(),
      null,
      null,
      Object.keys(normalizedCustom).length ? normalizedCustom : null
    );

    // Compute DE income-tax deductibility
    const dm: ExpenseDeductibilityMeta | null =
      input.deductibilityMeta ??
      Expense.extractDeductibilityMeta(
        Object.keys(normalizedCustom).length ? normalizedCustom : null
      );

    let priorGiftCents = 0;
    if (input.category === "GIFTS_BUSINESS_PARTNER" && dm?.recipient) {
      priorGiftCents = await this.giftThresholdQuery.sumGiftsByRecipientForYear({
        tenantId: input.tenantId,
        recipient: dm.recipient,
        year: input.issuedAt.getFullYear(),
      });
    }

    const deductResult = computeDeDeductibility({
      category: input.category ?? null,
      totalAmountCents: input.totalCents,
      meta: dm,
      priorGiftCentsThisYear: priorGiftCents,
    });
    expense.applyDeductibility(deductResult);

    await this.persistCreated(expense, input.tenantId);

    const indexRows = buildCustomFieldIndexes({
      tenantId: input.tenantId,
      entityType: "expense",
      entityId: expense.id,
      definitions,
      values: normalizedCustom,
    });
    if (indexRows.length) {
      await this.customFieldIndexes.upsertIndexesForEntity(
        input.tenantId,
        "expense",
        expense.id,
        indexRows
      );
    }

    await this.customFieldsWritePort.setEntityValues(
      input.tenantId,
      "expense",
      expense.id,
      normalizedCustom
    );
    await this.dimensionsWritePort.setEntityAssignments(
      input.tenantId,
      "expense",
      expense.id,
      input.dimensionAssignments ?? []
    );

    // Sync Tax Snapshot (moved from worker to API)
    if (expense.status === "APPROVED") {
      const tax = expense.taxAmountCents ?? 0;
      const subtotal = expense.totalCents - tax;
      await this.snapshots.upsert({
        tenantId: expense.tenantId,
        sourceType: "EXPENSE",
        sourceId: expense.id,
        subtotalAmountCents: subtotal,
        taxTotalAmountCents: tax,
        totalAmountCents: expense.totalCents,
        currency: expense.currency,
        calculatedAt: expense.issuedAt,
      });
    }

    await this.idempotency.store(this.actionKey, input.tenantId, input.idempotencyKey, {
      body: this.toJSON(expense),
    });

    return expense;
  }

  async createMcpDraft(
    input: {
      merchant: string;
      issuedAt: Date;
      amountCents: number;
      currency: string;
      category?: string;
    },
    ctx: { tenantId: string; workspaceId: string; userId: string },
    tx: TransactionContext
  ) {
    return this.createScopedDraft({ ...input, id: this.idGenerator.newId() }, ctx, tx, "mcp");
  }

  async createFromReceipt(
    input: {
      id: string;
      merchant: string;
      issuedAt: Date;
      amountCents: number;
      currency: string;
      category: string;
      companyCapture?: true;
    },
    ctx: { tenantId: string; workspaceId: string; userId: string },
    tx: TransactionContext
  ) {
    return this.createScopedDraft(input, ctx, tx, "email-receipt");
  }

  async createFromFinanceDocument(
    input: {
      id: string;
      merchant: string;
      issuedAt: Date;
      amountCents: number;
      currency: string;
      category?: string;
      financePurpose?: string;
      meal?: Pick<ExpenseDeductibilityMeta, "participants" | "occasion">;
    },
    ctx: { tenantId: string; workspaceId: string; userId: string },
    tx: TransactionContext
  ) {
    return this.createScopedDraft(input, ctx, tx, "finance-document");
  }

  private async createScopedDraft(
    input: {
      id: string;
      merchant: string;
      issuedAt: Date;
      amountCents: number;
      currency: string;
      category?: string;
      financePurpose?: string;
      meal?: Pick<ExpenseDeductibilityMeta, "participants" | "occasion">;
      companyCapture?: true;
    },
    ctx: { tenantId: string; workspaceId: string; userId: string },
    tx: TransactionContext,
    source: "email-receipt" | "mcp" | "finance-document"
  ) {
    const definitions = await this.customFieldDefinitions.listActiveByEntityType(
      ctx.workspaceId,
      "expense"
    );
    const custom = validateAndNormalizeCustomValues(definitions, {});
    if (input.financePurpose) {
      custom.financeDocumentPurpose = input.financePurpose;
    }
    if (input.meal) {
      custom.deductibilityMeta = input.meal;
    }
    const expense = new Expense(
      input.id,
      ctx.workspaceId,
      "DRAFT",
      input.merchant,
      input.amountCents,
      null,
      input.currency,
      input.category ?? null,
      input.issuedAt,
      ctx.userId,
      this.clock.now(),
      null,
      null,
      Object.keys(custom).length ? custom : null
    );
    if (!input.companyCapture) {
      expense.applyDeductibility(
        computeDeDeductibility({
          category: expense.category,
          totalAmountCents: expense.totalCents,
          meta: input.meal ?? null,
        })
      );
    }
    await this.persistCreated(expense, ctx.tenantId, tx, { workspaceId: ctx.workspaceId, source });
    return expense;
  }

  private async persistCreated(
    expense: Expense,
    tenantId: string,
    tx?: TransactionContext,
    scope?: { workspaceId: string; source: "email-receipt" | "mcp" | "finance-document" }
  ) {
    const txArgs: [] | [TransactionContext] = tx ? [tx] : [];
    await this.expenseRepo.create(expense, ...txArgs);
    await this.audit.log(
      {
        tenantId,
        userId: expense.createdByUserId,
        action: "expense.created",
        entityType: "Expense",
        entityId: expense.id,
        metadata: scope ?? {},
      },
      ...txArgs
    );
    await this.outbox.enqueue(
      {
        tenantId: expense.tenantId,
        eventType: "expense.created",
        payload: {
          expenseId: expense.id,
          tenantId: expense.tenantId,
          totalCents: expense.totalCents,
          taxAmountCents: expense.taxAmountCents,
          currency: expense.currency,
          issuedAt: expense.issuedAt.toISOString(),
          ...(scope ? { workspaceId: scope.workspaceId } : {}),
        },
      },
      ...txArgs
    );
  }

  private toJSON(expense: Expense) {
    return {
      id: expense.id,
      tenantId: expense.tenantId,
      status: expense.status,
      merchant: expense.merchant,
      totalCents: expense.totalCents,
      taxAmountCents: expense.taxAmountCents,
      currency: expense.currency,
      category: expense.category,
      issuedAt: expense.issuedAt.toISOString(),
      createdByUserId: expense.createdByUserId,
      archivedAt: expense.archivedAt?.toISOString(),
      archivedByUserId: expense.archivedByUserId,
      createdAt: expense.createdAt.toISOString(),
      custom: expense.custom,
    };
  }
}
