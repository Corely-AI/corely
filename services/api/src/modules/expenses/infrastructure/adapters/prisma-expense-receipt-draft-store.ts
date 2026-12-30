import { ExpiredFinanceInboxCursor } from "../../../../shared/finance-inbox/finance-inbox-source";
import { readFinanceInboxStoragePage } from "../../../../shared/infrastructure/read-finance-inbox-storage-page";
import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import {
  expenseReceiptAmountScale,
  ExpenseReceiptDraftSchema,
  type ExpenseReceiptDraft,
  type FinanceInboxItem,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import type {
  ExpenseReceiptDraftStore,
  ReceiptActor,
  ReceiptWorkspace,
} from "../../application/expense-receipt-draft-store";

import {
  inboxPosition,
  registerDetails,
  type FinanceInboxCandidate,
  type FinanceInboxSourcePage,
} from "../../../../shared/finance-inbox/finance-inbox-source";

import { FinanceRoutingJournal } from "../../../../shared/finance-inbox/finance-document-owner";

const moduleId = "expenses.receipt-email";
const settingsKey = (scope: ReceiptWorkspace) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `workspace:${scope.workspaceId}`,
  key: "enabled",
});
const draftKey = (scope: ReceiptWorkspace, key: string) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `drafts:${scope.workspaceId}`,
  key,
});
const tokenKey = (scope: ReceiptWorkspace, key: string) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `tokens:${scope.workspaceId}`,
  key,
});

@Injectable()
export class PrismaExpenseReceiptDraftStore implements ExpenseReceiptDraftStore {
  private readonly routing: FinanceRoutingJournal;

  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {
    this.routing = new FinanceRoutingJournal(kv, "expenses");
  }

  async enabled(scope: ReceiptWorkspace, tx?: TransactionContext) {
    return (await this.kv.get(settingsKey(scope), tx))?.value === true;
  }

  async setEnabled(scope: ReceiptWorkspace, enabled: boolean, tx: TransactionContext) {
    await this.kv.set({ ...settingsKey(scope), value: enabled }, tx);
  }

  async userForToken(scope: ReceiptWorkspace, token: string) {
    const value = (await this.kv.get(tokenKey(scope, token)))?.value;
    return typeof value === "string" ? value : null;
  }

  async bindToken(scope: ReceiptWorkspace, token: string, userId: string) {
    await this.kv.set({ ...tokenKey(scope, token), value: userId });
  }

  async find(scope: ReceiptWorkspace, id: string, tx?: TransactionContext) {
    const entry = await this.kv.get(draftKey(scope, id), tx);
    return entry ? ExpenseReceiptDraftSchema.parse(entry.value) : null;
  }

  async lock(scope: ReceiptWorkspace, id: string, tx: TransactionContext) {
    const key = draftKey(scope, id);
    // Serialize assignment and submission for a single imported receipt.
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT "id" FROM "ext"."ExtKv"
      WHERE "tenantId" = ${key.tenantId} AND "moduleId" = ${key.moduleId}
        AND "scope" = ${key.scope} AND "key" = ${key.key}
      FOR UPDATE
    `;
    return this.find(scope, id, tx);
  }

  async create(scope: ReceiptWorkspace, draft: ExpenseReceiptDraft, tx: TransactionContext) {
    const { count } = await getPrismaClient(this.prisma, tx).extKv.createMany({
      data: { ...draftKey(scope, draft.id), value: draft },
      skipDuplicates: true,
    });
    return count === 1;
  }

  async save(scope: ReceiptWorkspace, draft: ExpenseReceiptDraft, tx: TransactionContext) {
    await this.kv.set({ ...draftKey(scope, draft.id), value: draft }, tx);
  }

  async listFinanceInboxReceipts(
    actor: Omit<ReceiptActor, "canWrite">,
    { snapshotAt, after, take, recordId, register }: FinanceInboxSourcePage
  ): Promise<FinanceInboxCandidate[]> {
    const { tenantId, scope } = draftKey(actor, "");
    const assigned: Prisma.ExtKvWhereInput = {
      value: { path: ["claimantUserId"], equals: actor.userId },
    };
    const unassigned: Prisma.ExtKvWhereInput = {
      value: { path: ["claimantUserId"], equals: Prisma.JsonNull },
    };
    const rows = await readFinanceInboxStoragePage(this.prisma, after, async (client) => {
      const key = after ? { tenantId, moduleId, scope, key: after.id } : null;
      if (
        key &&
        !(await client.extKv.findUnique({
          where: { tenantId_moduleId_scope_key: key },
          select: { id: true },
        }))
      ) {
        throw new ExpiredFinanceInboxCursor();
      }
      return client.extKv.findMany({
        where: {
          tenantId,
          moduleId,
          scope,
          createdAt: { lte: snapshotAt },
          value: { path: ["submittedExpenseId"], equals: Prisma.JsonNull },
          key: recordId ?? (after ? { not: after.id } : undefined),
          OR: actor.canReview ? [assigned, unassigned] : [assigned],
        },
        orderBy: [{ createdAt: register?.order ?? "desc" }, { key: register?.order ?? "desc" }],
        ...(key ? { cursor: { tenantId_moduleId_scope_key: key } } : {}),
        take,
        select: { key: true, value: true, createdAt: true, updatedAt: true },
      });
    });
    const routed = await this.routing.routedIds(
      actor,
      rows.map(({ key }) => key)
    );
    return rows.map(({ key, value, createdAt, updatedAt }) => {
      const position = inboxPosition(key, createdAt);
      if (!register && routed.has(key)) {
        return { position, item: null };
      }
      const draft = ExpenseReceiptDraftSchema.parse(value);
      const item: FinanceInboxItem = {
        source: "RECEIPT_DRAFT",
        id: draft.id,
        revision: updatedAt.toISOString(),
        label: draft.filename,
        counterparty: draft.merchant,
        date: draft.expenseDate ?? draft.receivedAt.slice(0, 10),
        amountMinor: draft.amountCents,
        currency: draft.currency,
        amountScale: expenseReceiptAmountScale(draft),
        nextAction: "COMPLETE_DRAFT",
        responsibleRole: draft.claimantUserId ? "SUBMITTER" : "REVIEWER",
        overdue: null,
        reviewStatus: "DRAFT",
        paymentStatus: "NOT_DUE",
        filingStatus: null,
      };
      if (!register) {
        return { position, item };
      }
      return {
        position,
        item: null,
        record: {
          ...item,
          nextAction: routed.has(key) ? null : item.nextAction,
          register: registerDetails(createdAt, "DRAFT", {
            reference: draft.filename,
            submittedBy: draft.claimantUserId,
            category: draft.category,
            invoiceDate: draft.expenseDate,
            hasDocuments: true,
          }),
        },
      };
    });
  }

  async list(actor: ReceiptActor, after?: string, pageSize = 30) {
    const { tenantId, scope } = draftKey(actor, "");
    const assigned: Prisma.ExtKvWhereInput = {
      value: { path: ["claimantUserId"], equals: actor.userId },
    };
    const unassigned: Prisma.ExtKvWhereInput = {
      value: { path: ["claimantUserId"], equals: Prisma.JsonNull },
    };
    const requested: Prisma.ExtKvWhereInput = {
      value: { path: ["spendReviewRequested"], equals: true },
    };
    const visible = actor.canReview ? [assigned, unassigned] : [assigned];
    if (actor.canReview && actor.canWrite) {
      visible.push(requested);
    }
    const rows = await this.prisma.extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope,
        OR: visible,
        ...(after ? { key: { gt: after } } : {}),
      },
      orderBy: { key: "asc" },
      take: pageSize + 1,
      select: { key: true, value: true },
    });
    const page = rows.slice(0, pageSize);
    return {
      items: page.map(({ value }) => {
        const draft = ExpenseReceiptDraftSchema.parse(value);
        if (!draft.spendReviewRequested || draft.claimantUserId === actor.userId) {
          return draft;
        }
        return {
          id: draft.id,
          receivedAt: draft.receivedAt,
          claimantUserId: null,
          submittedExpenseId: null,
          spendReviewRequested: true,
          filename: "",
          merchant: null,
          expenseDate: null,
          amountCents: null,
          currency: null,
          category: null,
        };
      }),
      nextCursor: rows.length > page.length ? (page.at(-1)?.key ?? null) : null,
    };
  }
}
