import { NotFoundError, ValidationFailedError } from "@corely/domain";
import { isEmailedExpense } from "../../domain/emailed-expense";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { ExpenseRepositoryPort } from "../ports/expense-repository.port";
import type { AuditPort } from "../../../../shared/ports/audit.port";
import type { ClockPort } from "../../../../shared/ports/clock.port";
import { type PrismaService } from "@corely/data";
import { ExpenseDeductibilityMetaSchema } from "@corely/contracts";
import type { EntityDimensionAssignment, ExpenseDeductibilityMeta } from "@corely/contracts";
import {
  buildCustomFieldIndexes,
  type CustomFieldDefinitionPort,
  type CustomFieldIndexPort,
  validateAndNormalizeCustomValues,
} from "@corely/domain";
import type {
  CustomFieldsWritePort,
  DimensionsWritePort,
} from "../../../platform-custom-attributes/application/ports/custom-attributes.ports";
import { BadRequestException, ConflictException, Inject, NotFoundException } from "@nestjs/common";
import type { GiftThresholdQueryPort } from "../ports/gift-threshold-query.port";
import { GIFT_THRESHOLD_QUERY_PORT } from "../ports/gift-threshold-query.port";
import { computeDeDeductibility } from "../../domain/de-deductibility.service";
import { Expense } from "../../domain/expense.entity";

export interface UpdateExpenseInput {
  expenseId: string;
  merchantName?: string;
  expenseDate?: Date;
  totalAmountCents?: number;
  currency?: string;
  category?: string | null;
  vatRate?: number | null;
  custom?: Record<string, unknown> | null;
  customFieldValues?: Record<string, unknown> | null;
  dimensionAssignments?: EntityDimensionAssignment[];
  /** DE deductibility extra fields */
  deductibilityMeta?: ExpenseDeductibilityMeta | null;
}

export class UpdateExpenseUseCase {
  constructor(
    private readonly repo: ExpenseRepositoryPort,
    private readonly audit: AuditPort,
    private readonly clock: ClockPort,
    private readonly prisma: PrismaService,
    private readonly customFieldDefinitions: CustomFieldDefinitionPort,
    private readonly customFieldIndexes: CustomFieldIndexPort,
    private readonly dimensionsWritePort: DimensionsWritePort,
    private readonly customFieldsWritePort: CustomFieldsWritePort,
    @Inject(GIFT_THRESHOLD_QUERY_PORT)
    private readonly giftThresholdQuery: GiftThresholdQueryPort
  ) {}

  async execute(input: UpdateExpenseInput, ctx: UseCaseContext) {
    const tenantId = ctx.workspaceId ?? ctx.tenantId;
    if (!tenantId) {
      throw new ValidationFailedError("tenantId is required", [
        { message: "tenantId is required", members: ["tenantId"] },
      ]);
    }

    const expense = await this.repo.findById(tenantId, input.expenseId, { includeArchived: true });
    if (!expense) {
      throw new NotFoundError("Expense not found");
    }
    if (isEmailedExpense(expense.id)) {
      throw new ValidationFailedError("Submitted receipt details are read-only", []);
    }

    const incomingCustom = input.customFieldValues ?? input.custom ?? expense.custom ?? undefined;
    const definitions = await this.customFieldDefinitions.listActiveByEntityType(
      tenantId,
      "expense"
    );
    const normalizedCustom = validateAndNormalizeCustomValues(
      definitions,
      incomingCustom ?? undefined
    );

    await this.applyFields(
      expense,
      input,
      Object.keys(normalizedCustom).length ? normalizedCustom : null
    );

    await this.repo.update(expense);
    await this.audit.log({
      tenantId,
      userId: ctx.userId ?? "system",
      action: "expense.updated",
      entityType: "Expense",
      entityId: expense.id,
      metadata: {},
    });

    const indexRows = buildCustomFieldIndexes({
      tenantId,
      entityType: "expense",
      entityId: expense.id,
      definitions,
      values: normalizedCustom,
    });
    await this.customFieldIndexes.upsertIndexesForEntity(
      tenantId,
      "expense",
      expense.id,
      indexRows
    );

    await this.customFieldsWritePort.setEntityValues(
      tenantId,
      "expense",
      expense.id,
      normalizedCustom
    );
    if (input.dimensionAssignments) {
      await this.dimensionsWritePort.setEntityAssignments(
        tenantId,
        "expense",
        expense.id,
        input.dimensionAssignments
      );
    }

    // Sync Tax Snapshot (moved from worker to API)
    if (expense.status === "APPROVED") {
      const tax = expense.taxAmountCents ?? 0;
      const subtotal = expense.totalCents - tax;
      await this.prisma.taxSnapshot.upsert({
        where: {
          tenantId_sourceType_sourceId: {
            tenantId: expense.tenantId,
            sourceType: "EXPENSE",
            sourceId: expense.id,
          },
        },
        update: {
          subtotalAmountCents: subtotal,
          taxTotalAmountCents: tax,
          totalAmountCents: expense.totalCents,
          currency: expense.currency,
          calculatedAt: expense.issuedAt,
        },
        create: {
          tenantId: expense.tenantId,
          sourceType: "EXPENSE",
          sourceId: expense.id,
          jurisdiction: "DE",
          regime: "STANDARD_VAT",
          roundingMode: "PER_DOCUMENT",
          currency: expense.currency,
          calculatedAt: expense.issuedAt,
          subtotalAmountCents: subtotal,
          taxTotalAmountCents: tax,
          totalAmountCents: expense.totalCents,
          breakdownJson: "{}",
          version: 1,
        },
      });
    }

    return expense;
  }

  async previewMcpDraft(expenseId: string, workspaceId: string) {
    const draft = isEmailedExpense(expenseId)
      ? null
      : await this.repo.getDraftSnapshot(workspaceId, expenseId);
    if (!draft) {
      throw new NotFoundException("Manual expense draft unavailable");
    }
    return draft;
  }

  async updateMcpDraft(
    input: Pick<
      UpdateExpenseInput,
      "expenseId" | "merchantName" | "expenseDate" | "totalAmountCents" | "currency" | "category"
    >,
    ctx: { tenantId: string; workspaceId: string; userId: string },
    tx: TransactionContext,
    precondition?: string
  ) {
    const draft =
      !precondition || isEmailedExpense(input.expenseId)
        ? null
        : await this.repo.getDraftSnapshot(ctx.workspaceId, input.expenseId, tx);
    if (!draft || draft.revision !== precondition) {
      throw new ConflictException("Manual expense draft changed or is unavailable");
    }
    const expense = await this.repo.findById(ctx.workspaceId, input.expenseId, {}, tx);
    if (!expense) {
      throw new ConflictException("Manual expense draft changed or is unavailable");
    }
    if (
      input.totalAmountCents !== undefined &&
      expense.taxAmountCents !== null &&
      input.totalAmountCents < expense.taxAmountCents
    ) {
      throw new BadRequestException("Expense total is below the recorded tax amount");
    }
    const previousMetadata = expense.deductibilityMeta;
    const preservedFields = ExpenseDeductibilityMetaSchema.safeParse(previousMetadata);
    await this.applyFields(
      expense,
      { ...input, deductibilityMeta: preservedFields.success ? preservedFields.data : undefined },
      expense.custom,
      tx
    );
    if (previousMetadata) {
      expense.deductibilityMeta = { ...previousMetadata, ...expense.deductibilityMeta };
    }
    await this.repo.update(expense, tx);
    await this.audit.log(
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: "expense.updated",
        entityType: "Expense",
        entityId: expense.id,
        metadata: { workspaceId: ctx.workspaceId, source: "mcp" },
      },
      tx
    );
    return expense;
  }

  private async applyFields(
    expense: Expense,
    input: UpdateExpenseInput,
    custom: Record<string, unknown> | null,
    tx?: TransactionContext
  ) {
    const totalCents = input.totalAmountCents ?? expense.totalCents;
    const taxAmountCents =
      input.vatRate != null
        ? Math.round((totalCents * input.vatRate) / 100)
        : expense.taxAmountCents;
    expense.update({
      merchant: input.merchantName,
      totalCents,
      taxAmountCents,
      currency: input.currency ?? expense.currency,
      category: input.category ?? expense.category,
      issuedAt: input.expenseDate ?? expense.issuedAt,
      custom,
    });

    const meta = input.deductibilityMeta ?? Expense.extractDeductibilityMeta(custom);
    let priorGiftCents = 0;
    if (expense.category === "GIFTS_BUSINESS_PARTNER" && meta?.recipient) {
      const txArgs: [] | [TransactionContext] = tx ? [tx] : [];
      priorGiftCents = await this.giftThresholdQuery.sumGiftsByRecipientForYear(
        {
          tenantId: expense.tenantId,
          recipient: meta.recipient,
          year: expense.issuedAt.getFullYear(),
          excludeExpenseId: expense.id,
        },
        ...txArgs
      );
    }
    expense.applyDeductibility(
      computeDeDeductibility({
        category: expense.category,
        totalAmountCents: totalCents,
        meta,
        priorGiftCentsThisYear: priorGiftCents,
      })
    );
  }
}
