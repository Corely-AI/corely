import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import {
  ExpenseReceiptAccessGuard,
  type ReceiptAccessRequest,
} from "./expense-receipt-access.guard";
import {
  CreateExpenseWebInputSchema,
  ListExpensesInputSchema,
  type ExpenseDto,
  type ExpenseStatus,
} from "@corely/contracts";
import { parseListQuery } from "../../../shared/http/pagination";
import { resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { toAuthenticatedWorkspaceContext } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../identity/adapters/http/rbac.guard";
import { CreateExpenseUseCase } from "../application/use-cases/create-expense.usecase";
import { ArchiveExpenseUseCase } from "../application/use-cases/archive-expense.usecase";
import { UnarchiveExpenseUseCase } from "../application/use-cases/unarchive-expense.usecase";
import { ListExpensesUseCase } from "../application/use-cases/list-expenses.usecase";
import { GetExpenseUseCase } from "../application/use-cases/get-expense.usecase";
import { UpdateExpenseUseCase } from "../application/use-cases/update-expense.usecase";
import { TransitionExpenseUseCase } from "../application/use-cases/transition-expense.usecase";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX } from "@corely/domain";
import { isEmailedExpense } from "../domain/emailed-expense";
import type { Expense } from "../domain/expense.entity";
import { ExpenseCapabilitiesBuilder } from "../domain/expense-capabilities.builder";

/** Scope and creator come from the authenticated request; body values for them are ignored. */
const ExpenseHttpInputSchema = CreateExpenseWebInputSchema.omit({ tenantId: true })
  .partial()
  .extend({
    merchant: z.string().optional(),
    totalCents: z.number().optional(),
    issuedAt: z.string().optional(),
    expenseDate: z.string().optional(),
    vatRate: z.number().optional(),
    idempotencyKey: z.string().optional(),
    deductibilityMeta: z
      .object({
        participants: z.string().optional(),
        occasion: z.string().optional(),
        recipient: z.string().optional(),
        businessUsePercent: z.number().int().min(0).max(100).optional(),
        travelMeta: z
          .object({
            date: z.string(),
            absenceHours: z.number().optional(),
            country: z.string().optional(),
          })
          .optional(),
        homeOfficeDays: z.number().int().min(0).optional(),
      })
      .optional()
      .nullable(),
  });

// Write access is the default so that a new route cannot be left without a permission check.
@Controller("expenses")
@UseGuards(AuthGuard, RbacGuard, ExpenseReceiptAccessGuard)
@RequirePermission("expenses.write")
export class ExpensesController {
  constructor(
    private readonly createExpenseUseCase: CreateExpenseUseCase,
    private readonly archiveExpenseUseCase: ArchiveExpenseUseCase,
    private readonly unarchiveExpenseUseCase: UnarchiveExpenseUseCase,
    private readonly listExpensesUseCase: ListExpensesUseCase,
    private readonly getExpenseUseCase: GetExpenseUseCase,
    private readonly updateExpenseUseCase: UpdateExpenseUseCase,
    private readonly transitionExpenseUseCase: TransitionExpenseUseCase
  ) {}

  @Post()
  async create(@Body() body: unknown, @Req() req: ReceiptAccessRequest) {
    const input = ExpenseHttpInputSchema.parse(body);
    const ctx = toAuthenticatedWorkspaceContext(req);

    const tenantId = ctx.workspaceId ?? ctx.tenantId;
    if (!tenantId) {
      throw new BadRequestException("Missing tenant/workspace id");
    }

    const merchant = input.merchant ?? input.merchantName;
    if (!merchant) {
      throw new BadRequestException("Missing merchant");
    }

    const totalCents = input.totalCents ?? input.totalAmountCents;
    if (typeof totalCents !== "number") {
      throw new BadRequestException("Missing total amount");
    }

    const currency = input.currency;
    if (!currency) {
      throw new BadRequestException("Missing currency");
    }

    const issuedAtStr = input.issuedAt ?? input.expenseDate ?? new Date().toISOString();
    const issuedAt = new Date(issuedAtStr);
    if (Number.isNaN(issuedAt.getTime())) {
      throw new BadRequestException("Invalid date");
    }

    const vatRate = typeof input.vatRate === "number" ? input.vatRate : undefined;
    const taxAmountCents = vatRate != null ? Math.round((totalCents * vatRate) / 100) : null;

    const expense = await this.createExpenseUseCase.execute(
      {
        tenantId,
        merchant,
        totalCents,
        taxAmountCents,
        currency,
        category: input.category,
        createdByUserId: ctx.userId,
        custom: input.custom,
        customFieldValues: input.customFieldValues,
        dimensionAssignments: input.dimensionAssignments,
        issuedAt,
        idempotencyKey: resolveIdempotencyKey(req) ?? input.idempotencyKey ?? "default",
        deductibilityMeta: input.deductibilityMeta ?? null,
      },
      ctx
    );

    const payload = this.mapExpenseDto(expense);
    // Return both flat fields (for existing tests) and contract shape under "expense"
    return { ...payload, expense: payload };
  }

  @Get()
  @RequirePermission("expenses.read")
  async list(@Query() query: Record<string, unknown>, @Req() req: ReceiptAccessRequest) {
    const listQuery = parseListQuery(query, { defaultPageSize: 20 });
    const ctx = toAuthenticatedWorkspaceContext(req);
    const category = typeof query.category === "string" ? query.category : undefined;
    const status = typeof query.status === "string" ? (query.status as ExpenseStatus) : undefined;
    const parsed = ListExpensesInputSchema.partial().safeParse({
      ...query,
      dimensionFilters:
        typeof query.dimensionFilters === "string" ? query.dimensionFilters : undefined,
      customFieldFilters:
        typeof query.customFieldFilters === "string" ? query.customFieldFilters : undefined,
    });
    const dimensionFilters = parsed.success ? parsed.data.dimensionFilters : undefined;
    const customFieldFilters = parsed.success ? parsed.data.customFieldFilters : undefined;

    const result = await this.listExpensesUseCase.execute(
      {
        page: listQuery.page,
        pageSize: listQuery.pageSize,
        q: listQuery.q,
        cursor: typeof query.cursor === "string" ? query.cursor : undefined,
        includeArchived: listQuery.includeArchived,
        includeEmailedReceipts: req.includeEmailedExpenses === true,
        category,
        status,
        merchantName: typeof query.merchantName === "string" ? query.merchantName : undefined,
        fromDate: typeof query.fromDate === "string" ? query.fromDate : undefined,
        toDate: typeof query.toDate === "string" ? query.toDate : undefined,
        dimensionFilters,
        customFieldFilters,
      },
      ctx
    );

    const items = result.items.map((expense) => this.mapExpenseDto(expense));
    return { items, expenses: items, pageInfo: result.pageInfo, nextCursor: result.nextCursor };
  }

  @Get(":expenseId")
  @RequirePermission("expenses.read")
  async getOne(@Param("expenseId") expenseId: string, @Req() req: ReceiptAccessRequest) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    const includeArchived =
      req.query?.includeArchived === "true" || req.query?.includeArchived === "1";

    const expense = await this.getExpenseUseCase.execute({ expenseId, includeArchived }, ctx);
    const dto = this.mapExpenseDto(expense);
    if (
      isEmailedExpense(expense.id) &&
      (expense.createdByUserId === ctx.userId || req.canManageEmailedExpense) &&
      expense.tenantId === ctx.workspaceId
    ) {
      dto.receipts = [{ documentId: `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${expense.id}` }];
    }

    const capabilities = new ExpenseCapabilitiesBuilder(dto, req.canManageEmailedExpense).build();

    return { expense: dto, capabilities };
  }

  @Patch(":expenseId")
  async update(
    @Param("expenseId") expenseId: string,
    @Body() body: unknown,
    @Req() req: ReceiptAccessRequest
  ) {
    const input = ExpenseHttpInputSchema.parse(body);
    const ctx = toAuthenticatedWorkspaceContext(req);

    const expenseDateStr = input.expenseDate ?? input.issuedAt;
    const expenseDate = expenseDateStr ? new Date(expenseDateStr) : undefined;
    if (expenseDate && Number.isNaN(expenseDate.getTime())) {
      throw new BadRequestException("Invalid expense date");
    }

    const updated = await this.updateExpenseUseCase.execute(
      {
        expenseId,
        merchantName: input.merchant ?? input.merchantName,
        expenseDate,
        totalAmountCents: input.totalCents ?? input.totalAmountCents,
        currency: input.currency,
        category: input.category ?? null,
        vatRate: input.vatRate ?? null,
        custom: input.custom ?? null,
        customFieldValues: input.customFieldValues ?? null,
        dimensionAssignments: input.dimensionAssignments,
        deductibilityMeta: input.deductibilityMeta ?? null,
      },
      ctx
    );

    return { expense: this.mapExpenseDto(updated) };
  }

  @Delete(":expenseId")
  async delete(@Param("expenseId") expenseId: string, @Req() req: ReceiptAccessRequest) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    await this.archiveExpenseUseCase.execute({ expenseId }, ctx);
    return { archived: true };
  }

  @Post(":expenseId/archive")
  async archive(@Param("expenseId") expenseId: string, @Req() req: ReceiptAccessRequest) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    await this.archiveExpenseUseCase.execute({ expenseId }, ctx);
    return { archived: true };
  }

  @Post(":expenseId/unarchive")
  async unarchive(@Param("expenseId") expenseId: string, @Req() req: ReceiptAccessRequest) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    await this.unarchiveExpenseUseCase.execute({ expenseId }, ctx);
    return { archived: false };
  }

  @Post(":expenseId/transition")
  async transition(
    @Param("expenseId") expenseId: string,
    @Body() body: { to: ExpenseStatus; reason?: string },
    @Req() req: ReceiptAccessRequest
  ) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    if (!body.to) {
      throw new BadRequestException("Missing target status 'to'");
    }
    await this.transitionExpenseUseCase.execute(
      {
        expenseId,
        to: body.to,
        reason: body.reason,
      },
      ctx
    );
    return { success: true };
  }

  private mapExpenseDto(expense: Expense): ExpenseDto {
    const taxAmountCents = expense.taxAmountCents ?? null;
    return {
      id: expense.id,
      tenantId: expense.tenantId,
      status: expense.status,
      expenseDate: expense.issuedAt.toISOString().slice(0, 10),
      merchantName: expense.merchant,
      supplierPartyId: null,
      currency: expense.currency,
      notes: null,
      category: expense.category,
      totalAmountCents: expense.totalCents,
      taxAmountCents,
      archivedAt: expense.archivedAt?.toISOString() ?? null,
      createdAt: expense.createdAt.toISOString(),
      updatedAt: expense.createdAt.toISOString(),
      lines: [],
      receipts: [],
      custom: expense.custom ?? undefined,
      deductibility: expense.toDeductibilityResult(),
    };
  }
}
