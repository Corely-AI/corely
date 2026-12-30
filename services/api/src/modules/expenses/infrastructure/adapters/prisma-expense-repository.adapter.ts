import { ExpiredFinanceInboxCursor } from "../../../../shared/finance-inbox/finance-inbox-source";
import { readFinanceInboxStoragePage } from "../../../../shared/infrastructure/read-finance-inbox-storage-page";
import {
  inboxPosition,
  registerDetails,
  type FinanceInboxCandidate,
  type FinanceInboxSourcePage,
} from "../../../../shared/finance-inbox/finance-inbox-source";
import { ConflictException, Injectable } from "@nestjs/common";
import type { FinanceInboxItem } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { PrismaService, getPrismaClient } from "@corely/data";
import { Prisma } from "@prisma/client";
import {
  type ExpenseDraftSnapshot,
  type ExpenseListFilters,
  type ExpenseListResult,
  type ExpenseRepositoryPort,
} from "../../application/ports/expense-repository.port";
import { EMAILED_EXPENSE_PREFIX } from "../../domain/emailed-expense";
import { isFinanceRoutedExpense } from "../../domain/finance-routed-expense";
import { Expense } from "../../domain/expense.entity";

@Injectable()
export class PrismaExpenseRepository implements ExpenseRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(expense: Expense, tx?: TransactionContext): Promise<void> {
    const client = getPrismaClient(this.prisma, tx as any);
    await client.expense.create({
      data: {
        id: expense.id,
        tenantId: expense.tenantId,
        status: expense.status,
        merchantName: expense.merchant,
        expenseDate: expense.issuedAt,
        totalAmountCents: expense.totalCents,
        taxAmountCents: expense.taxAmountCents ?? undefined,
        currency: expense.currency,
        category: expense.category ?? undefined,
        archivedAt: expense.archivedAt ?? undefined,
        archivedByUserId: expense.archivedByUserId ?? undefined,
        createdByUserId: expense.createdByUserId ?? undefined,
        custom: expense.custom as any,
        deductiblePercent: expense.deductiblePercent ?? undefined,
        deductibleAmountCents: expense.deductibleAmountCents ?? undefined,
        nonDeductibleAmountCents: expense.nonDeductibleAmountCents ?? undefined,
        deductibilityRuleKind: expense.deductibilityRuleKind ?? undefined,
        deductibilityMeta: (expense.deductibilityMeta as any) ?? undefined,
      } as any,
    });
  }

  async update(expense: Expense, tx?: TransactionContext): Promise<void> {
    const client = getPrismaClient(this.prisma, tx as any);
    const routed = isFinanceRoutedExpense(expense.id);
    await client.expense
      .update({
        where: {
          id: expense.id,
          tenantId: expense.tenantId,
          ...(routed ? { status: expense.loadedStatus, archivedAt: expense.loadedArchivedAt } : {}),
        },
        data: {
          status: expense.status,
          merchantName: expense.merchant,
          expenseDate: expense.issuedAt,
          totalAmountCents: expense.totalCents,
          taxAmountCents: expense.taxAmountCents ?? undefined,
          currency: expense.currency,
          category: expense.category ?? undefined,
          archivedAt: expense.archivedAt ?? undefined,
          archivedByUserId: expense.archivedByUserId ?? undefined,
          custom: expense.custom as any,
          deductiblePercent: expense.deductiblePercent ?? null,
          deductibleAmountCents: expense.deductibleAmountCents ?? null,
          nonDeductibleAmountCents: expense.nonDeductibleAmountCents ?? null,
          deductibilityRuleKind: expense.deductibilityRuleKind ?? null,
          deductibilityMeta: (expense.deductibilityMeta as any) ?? null,
        } as any,
      })
      .catch((error: unknown) => {
        if (
          routed &&
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2025"
        ) {
          throw new ConflictException("The routed expense changed. Reload this record");
        }
        throw error;
      });
  }

  async findById(
    tenantId: string,
    id: string,
    opts?: { includeArchived?: boolean },
    tx?: TransactionContext
  ): Promise<Expense | null> {
    const client = getPrismaClient(this.prisma, tx as any);
    const data = await client.expense.findFirst({
      where: { id, tenantId, archivedAt: opts?.includeArchived ? undefined : null },
    });
    return data ? this.mapExpense(data) : null;
  }

  async getDraftSnapshot(
    tenantId: string,
    id: string,
    tx?: TransactionContext,
    includeRejected = false
  ) {
    const [row] = await getPrismaClient(this.prisma, tx).$queryRaw<ExpenseDraftSnapshot[]>(
      Prisma.sql`
        SELECT xmin::text || ':' || extract(epoch FROM "updatedAt")::text AS "revision",
          "merchantName", "expenseDate", "totalAmountCents", "currency", "category"
        FROM "billing"."Expense"
        WHERE "tenantId" = ${tenantId} AND "id" = ${id}
          AND ("status" = 'DRAFT' ${includeRejected ? Prisma.sql`OR "status" = 'REJECTED'` : Prisma.empty})
          AND "archivedAt" IS NULL
        ${tx ? Prisma.sql`FOR UPDATE` : Prisma.empty}
      `
    );
    return row ?? null;
  }

  async listFinanceInboxExpenses(
    workspaceId: string,
    { snapshotAt, after, take, recordId, register }: FinanceInboxSourcePage
  ): Promise<FinanceInboxCandidate[]> {
    const items = await readFinanceInboxStoragePage(this.prisma, after, async (client) => {
      const anchor = after
        ? await client.expense.findFirst({
            where: { id: after.id, tenantId: workspaceId },
            select: { id: true },
          })
        : null;
      if (after && !anchor) {
        throw new ExpiredFinanceInboxCursor();
      }
      return client.expense.findMany({
        where: {
          // Expense persistence uses the workspace ID as the owner key.
          tenantId: workspaceId,
          archivedAt: null,
          status: register ? undefined : { in: ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"] },
          createdAt: { lte: snapshotAt },
          id: recordId ?? (anchor ? { not: anchor.id } : undefined),
        },
        orderBy: [{ createdAt: register?.order ?? "desc" }, { id: register?.order ?? "desc" }],
        ...(anchor ? { cursor: anchor } : {}),
        take,
        select: {
          id: true,
          merchantName: true,
          expenseDate: true,
          createdAt: true,
          updatedAt: true,
          totalAmountCents: true,
          category: true,
          custom: register ? true : undefined,
          createdByUserId: true,
          currency: true,
          status: true,
        },
      });
    });
    const steps = {
      DRAFT: ["COMPLETE_DRAFT", "OPERATOR", "DRAFT"],
      SUBMITTED: ["REVIEW", "REVIEWER", "PENDING"],
      APPROVED: ["RECORD_PAYMENT", "FINANCE", "APPROVED"],
      REJECTED: ["CORRECT", "OPERATOR", "CORRECTION_REQUIRED"],
    } as const;
    return items.map((expense) => {
      const position = inboxPosition(expense.id, expense.createdAt);
      if (!register && expense.status === "PAID") {
        return { position, item: null };
      }
      const paid = expense.status === "PAID";
      const companyPaid = isFinanceRoutedExpense(expense.id);
      const approved = expense.status === "APPROVED";
      const [nextAction, responsibleRole, reviewStatus] = steps[paid ? "APPROVED" : expense.status];
      const item: FinanceInboxItem = {
        source: "EXPENSE",
        id: expense.id,
        revision: expense.updatedAt.toISOString(),
        canRouteDocument: companyPaid,
        label: null,
        counterparty: expense.merchantName,
        date: expense.expenseDate.toISOString().slice(0, 10),
        amountMinor: expense.totalAmountCents,
        outstandingMinor: approved && !companyPaid ? expense.totalAmountCents : null,
        currency: expense.currency,
        amountScale: 2,
        nextAction: approved && companyPaid ? "RECONCILE" : nextAction,
        responsibleRole,
        overdue: null,
        reviewStatus,
        paymentStatus: approved && !companyPaid ? "OUTSTANDING" : null,
        filingStatus: null,
      };
      if (!register) {
        return { position, item };
      }
      const custom = expense.custom;
      const purpose =
        custom && typeof custom === "object" && !Array.isArray(custom)
          ? custom.financeDocumentPurpose
          : null;
      return {
        position,
        item: null,
        record: {
          ...item,
          nextAction: paid ? null : item.nextAction,
          paymentStatus: paid ? "SETTLED" : (item.paymentStatus ?? "NOT_DUE"),
          register: registerDetails(expense.createdAt, expense.status, {
            category: expense.category,
            description: typeof purpose === "string" ? purpose : null,
            invoiceDate: item.date,
            submittedBy: expense.createdByUserId,
            outstandingMinor: approved && !companyPaid ? expense.totalAmountCents : paid ? 0 : null,
            hasDocuments: companyPaid || expense.id.startsWith(EMAILED_EXPENSE_PREFIX),
          }),
        },
      };
    });
  }

  async list(
    tenantId: string,
    filters: ExpenseListFilters,
    pagination: { page: number; pageSize: number; cursor?: string | null },
    tx?: TransactionContext
  ): Promise<ExpenseListResult> {
    const client = getPrismaClient(this.prisma, tx as any);
    const where: any = {
      tenantId,
      archivedAt: filters.includeArchived ? undefined : null,
    };
    if (filters.includeEmailedReceipts === false) {
      where.NOT = { id: { startsWith: EMAILED_EXPENSE_PREFIX } };
    }
    if (filters.entityIds) {
      if (filters.entityIds.length === 0) {
        return { items: [], total: 0, nextCursor: null };
      }
      where.id = { in: filters.entityIds };
    }
    if (filters.status) {
      if (Array.isArray(filters.status)) {
        where.status = { in: filters.status };
      } else {
        where.status = filters.status;
      }
    }
    if (filters.q) {
      where.OR = [
        { merchantName: { contains: filters.q, mode: "insensitive" } },
        { category: { contains: filters.q, mode: "insensitive" } },
      ];
    }
    if (filters.merchantName) {
      where.merchantName = { contains: filters.merchantName, mode: "insensitive" };
    }
    if (filters.category) {
      where.category = filters.category;
    }
    if (filters.fromDate || filters.toDate) {
      where.expenseDate = {};
      if (filters.fromDate) {
        where.expenseDate.gte = filters.fromDate;
      }
      if (filters.toDate) {
        where.expenseDate.lte = filters.toDate;
      }
    }

    // Structured filters placeholder
    if (filters.structuredFilters && Array.isArray(filters.structuredFilters)) {
      for (const f of filters.structuredFilters) {
        if (f.field === "status" && f.operator === "in" && Array.isArray(f.value)) {
          where.status = { in: f.value };
        }
      }
    }

    const skip = (pagination.page - 1) * pagination.pageSize;
    const take = pagination.pageSize;

    // Sort mapping
    let orderBy: any[] = [{ expenseDate: "desc" }, { createdAt: "desc" }];
    if (filters.sort) {
      const [field, dir] = filters.sort.split(":");
      const direction = dir === "asc" ? "asc" : "desc";
      const map: Record<string, string> = {
        issuedAt: "expenseDate",
        expenseDate: "expenseDate",
        totalCents: "totalAmountCents",
        merchant: "merchantName",
        category: "category",
        status: "status",
        createdAt: "createdAt",
      };
      if (map[field]) {
        orderBy = [{ [map[field]]: direction }];
        // Secondary sort to ensure determinstic pagination
        if (field !== "createdAt") {
          orderBy.push({ createdAt: "desc" });
        }
      }
    }

    orderBy.push({ id: "desc" });
    const [rows, total] = await Promise.all([
      client.expense.findMany({
        where,
        orderBy,
        skip,
        take,
      }),
      client.expense.count({ where }),
    ]);

    const nextCursor =
      rows.length === pagination.pageSize && skip + rows.length < total
        ? (rows[rows.length - 1]?.id ?? null)
        : null;

    return {
      items: rows.map((row) => this.mapExpense(row)),
      total,
      nextCursor,
    };
  }

  private mapExpense(data: any): Expense {
    return new Expense(
      data.id,
      data.tenantId,
      data.status,
      data.merchantName ?? "",
      data.totalAmountCents,
      data.taxAmountCents ?? null,
      data.currency,
      data.category ?? null,
      new Date(data.expenseDate),
      data.createdByUserId ?? "",
      new Date(data.createdAt),
      data.archivedAt ? new Date(data.archivedAt) : null,
      data.archivedByUserId ?? null,
      data.custom as any,
      data.deductiblePercent ?? null,
      data.deductibleAmountCents ?? null,
      data.nonDeductibleAmountCents ?? null,
      data.deductibilityRuleKind ?? null,
      (data.deductibilityMeta as any) ?? null
    );
  }
}
