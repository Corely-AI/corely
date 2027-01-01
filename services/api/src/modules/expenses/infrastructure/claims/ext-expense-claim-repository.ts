import { ExpiredFinanceInboxCursor } from "../../../../shared/finance-inbox/finance-inbox-source";
import { readFinanceInboxStoragePage } from "../../../../shared/infrastructure/read-finance-inbox-storage-page";
import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import {
  ExpenseClaimDraftSchema,
  ExpenseClaimEventSchema,
  ExpenseClaimExportLineTypeSchema,
  ExpenseClaimExportSchema,
  ExpenseClaimExportSummarySchema,
  ExpenseClaimLimitSchema,
  ExpenseClaimReceiptSchema,
  ExpenseClaimReimbursementSchema,
  ExpenseClaimStatusSchema,
  ExpenseClaimSubmissionSchema,
  type ExpenseClaimExport,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { FinanceInboxSourcePage } from "../../../../shared/finance-inbox/finance-inbox-source";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  ExpenseClaimRepository,
  type ClaimListFilter,
  type ClaimReplay,
  type ClaimReviewSettingsRecord,
  type ClaimScope,
  type SimilarClaims,
  type StoredReading,
} from "../../application/claims/claim-repository.port";
import { reimbursementBalance, wasApproved } from "../../domain/claims/claim-bookkeeping";
import { hasPendingExport } from "../../domain/claims/claim-export";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";

// ext.kv layout (moduleId "expenses.claims", scope "workspace:<workspaceId>:<bucket>"):
//   records   key <claimId>        ExpenseClaimRecord + `index` (derived on save, for queries)
//   commands  key <command hash>   ClaimReplay
//   settings  key "review"         ClaimReviewSettingsRecord
//   exports   key <batchId>        ExpenseClaimExport, written once
//   readings  key <receiptId>      StoredReading
const moduleId = "expenses.claims";
const keyFor = (scope: ClaimScope, bucket: string, key: string) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `workspace:${scope.workspaceId}:${bucket}`,
  key,
});

const exportedLineSchema = z.object({
  lineId: z.string(),
  batchId: z.string(),
  batchNumber: z.number().int().positive(),
  at: z.string(),
  submissionNumber: z.number().int().positive(),
  type: ExpenseClaimExportLineTypeSchema,
  reimbursementId: z.string().nullable(),
  reversesLineId: z.string().nullable(),
});
const recordSchema = z.object({
  routedDocument: z.boolean().optional(),
  id: z.string().uuid(),
  claimantUserId: z.string(),
  staffId: z.string(),
  employeeName: z.string(),
  status: ExpenseClaimStatusSchema,
  version: z.number().int().positive(),
  draft: ExpenseClaimDraftSchema,
  receipts: z.array(ExpenseClaimReceiptSchema),
  submissions: z.array(ExpenseClaimSubmissionSchema),
  history: z.array(ExpenseClaimEventSchema),
  approval: z.object({ policyId: z.string(), reviewerUserId: z.string() }).nullable().default(null),
  reimbursements: z.array(ExpenseClaimReimbursementSchema).default([]),
  exportedLines: z.array(exportedLineSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const settingsSchema = z.object({
  version: z.number().int().positive(),
  defaultPolicyId: z.string(),
  alternatePolicyId: z.string().nullable(),
  thresholds: z.array(
    z.object({ currency: z.string(), amountCents: z.number().int(), policyId: z.string() })
  ),
  limits: z.array(ExpenseClaimLimitSchema),
  requireMealParticipants: z.boolean().optional(),
  lastCommand: z.object({ key: z.string(), fingerprint: z.string() }),
});
const replaySchema = z.object({ fingerprint: z.string(), record: recordSchema });

const rawFieldSchema = z.object({
  value: z.string().nullable(),
  evidence: z.string().nullable(),
  certain: z.boolean(),
});
const readingSchema = z.object({
  source: z.object({ provider: z.string(), model: z.string(), promptVersion: z.string() }),
  raw: z.object({
    isReceipt: z.boolean(),
    merchant: rawFieldSchema,
    date: rawFieldSchema,
    total: rawFieldSchema,
    currency: z.string().nullable(),
    category: z.string().nullable(),
  }),
  readAt: z.string(),
});

const contains = (path: string, item: Prisma.InputJsonValue): Prisma.ExtKvWhereInput => ({
  value: { path: [path], array_contains: [item] },
});
const field = (path: string, equals: string | number | boolean): Prisma.ExtKvWhereInput => ({
  value: { path: path.split("."), equals },
});

@Injectable()
export class ExtExpenseClaimRepository extends ExpenseClaimRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {
    super();
  }

  transaction<T>(scope: ClaimScope, work: (tx: TransactionContext) => Promise<T>) {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        await this.lock(scope, tx);
        return work(tx);
      },
      { timeout: 15000 }
    );
  }

  async lock(scope: ClaimScope, tx: TransactionContext) {
    const lock = JSON.stringify([moduleId, scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
  }

  async get(scope: ClaimScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "records", id), tx);
    return row ? (recordSchema.parse(row.value) as ExpenseClaimRecord) : null;
  }

  async save(scope: ClaimScope, record: ExpenseClaimRecord, tx: TransactionContext) {
    const { state, outstandingCents } = reimbursementBalance(record);
    const approved = wasApproved(record);
    const index = {
      approved,
      openReimbursement:
        state === "EXCEEDED" ? approved : record.status === "APPROVED" && outstandingCents > 0,
      openExport: approved && hasPendingExport(record),
    };
    await this.kv.set({ ...keyFor(scope, "records", record.id), value: { ...record, index } }, tx);
  }

  async list(scope: ClaimScope, filter: ClaimListFilter) {
    const { tenantId, scope: kvScope } = keyFor(scope, "records", "");
    const { audience, status, open, page, pageSize } = filter;
    const conditions = this.audienceConditions(audience);
    if (open) {
      conditions.push(
        field(open === "export" ? "index.openExport" : "index.openReimbursement", true)
      );
    }
    if (status) {
      conditions.push(field("status", status));
    }
    if (filter.excludeClaimant) {
      conditions.push({ NOT: field("claimantUserId", filter.excludeClaimant) });
    }
    const where: Prisma.ExtKvWhereInput = { tenantId, moduleId, scope: kvScope, AND: conditions };
    const [rows, total] = await Promise.all([
      this.prisma.extKv.findMany({
        where,
        select: { value: true },
        orderBy: [{ updatedAt: "desc" }, { key: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.extKv.count({ where }),
    ]);
    return {
      items: rows.map(({ value }) => recordSchema.parse(value) as ExpenseClaimRecord),
      total,
    };
  }

  async listPayableClaims(
    claimScope: ClaimScope,
    bookkeeperId: string,
    take: number,
    afterId?: string
  ) {
    const { tenantId, scope } = keyFor(claimScope, "records", "");
    // Resolve the anchor independently of current eligibility and keep its timestamp in PostgreSQL.
    const seek = afterId
      ? Prisma.sql`AND (claim."createdAt", claim.key) < (
          SELECT anchor."createdAt", anchor.key
          FROM ext."ExtKv" anchor
          WHERE anchor."tenantId" = ${tenantId} AND anchor."moduleId" = ${moduleId}
            AND anchor.scope = ${scope} AND anchor.key = ${afterId}
        )`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ value: Prisma.JsonValue }>>`
      SELECT claim.value
      FROM ext."ExtKv" claim
      WHERE claim."tenantId" = ${tenantId} AND claim."moduleId" = ${moduleId}
        AND claim.scope = ${scope}
        AND claim.value #> '{index,approved}' = 'true'::jsonb
        AND claim.value #> '{index,openReimbursement}' = 'true'::jsonb
        AND claim.value->>'status' = 'APPROVED'
        AND claim.value->>'claimantUserId' <> ${bookkeeperId}
        ${seek}
      ORDER BY claim."createdAt" DESC, claim.key DESC
      LIMIT ${take}`;
    return rows.map(({ value }) => recordSchema.parse(value) as ExpenseClaimRecord);
  }

  private audienceConditions(audience: ClaimListFilter["audience"]): Prisma.ExtKvWhereInput[] {
    return {
      claimant: [field("claimantUserId", audience.userId)],
      bookkeeper: [field("index.approved", true)],
      reviewer: [
        field("approval.reviewerUserId", audience.userId),
        { NOT: field("claimantUserId", audience.userId) },
        { NOT: field("status", "DRAFT") },
        { NOT: field("status", "WITHDRAWN") },
      ],
    }[audience.kind];
  }

  async listFinanceInboxClaims(
    claimScope: ClaimScope,
    audiences: ClaimListFilter["audience"][],
    { snapshotAt, after, take, recordId, register }: FinanceInboxSourcePage
  ) {
    const { tenantId, scope } = keyFor(claimScope, "records", "");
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
          key: recordId ?? (after ? { not: after.id } : undefined),
          OR: audiences.map((audience) => ({ AND: this.audienceConditions(audience) })),
        },
        orderBy: [{ createdAt: register?.order ?? "desc" }, { key: register?.order ?? "desc" }],
        ...(key ? { cursor: { tenantId_moduleId_scope_key: key } } : {}),
        take,
        select: { key: true, value: true, createdAt: true },
      });
    });
    return rows.map(({ value, ...cursor }) => ({
      ...cursor,
      claim: recordSchema.parse(value) as ExpenseClaimRecord,
    }));
  }

  async unassignedSubmissions(scope: ClaimScope, tx: TransactionContext) {
    const client = tx as unknown as Prisma.TransactionClient;
    const { tenantId, scope: kvScope } = keyFor(scope, "records", "");
    const rows = await client.extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope: kvScope,
        AND: [
          field("status", "SUBMITTED"),
          { value: { path: ["approval"], equals: Prisma.AnyNull } },
        ],
      },
      select: { value: true },
    });
    return rows.map(({ value }) => recordSchema.parse(value) as ExpenseClaimRecord);
  }

  async replay(scope: ClaimScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "commands", key), tx);
    return row ? (replaySchema.parse(row.value) as ClaimReplay) : null;
  }

  async pendingExport(scope: ClaimScope, limit: number, tx?: TransactionContext) {
    const client = tx ? (tx as unknown as Prisma.TransactionClient) : this.prisma;
    const { tenantId, scope: kvScope } = keyFor(scope, "records", "");
    const where = { tenantId, moduleId, scope: kvScope, ...field("index.openExport", true) };
    const [rows, total] = await Promise.all([
      client.extKv.findMany({
        where,
        select: { value: true },
        orderBy: [{ createdAt: "asc" }, { key: "asc" }],
        take: limit,
      }),
      client.extKv.count({ where }),
    ]);
    return {
      items: rows.map(({ value }) => recordSchema.parse(value) as ExpenseClaimRecord),
      total,
    };
  }

  async getExport(scope: ClaimScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "exports", id), tx);
    return row ? ExpenseClaimExportSchema.parse(row.value) : null;
  }

  async addExport(scope: ClaimScope, batch: ExpenseClaimExport, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, "exports", batch.id), value: batch }, tx);
  }

  async listExports(scope: ClaimScope, page: number, pageSize: number, tx?: TransactionContext) {
    const client = tx ? (tx as unknown as Prisma.TransactionClient) : this.prisma;
    const { tenantId, scope: kvScope } = keyFor(scope, "exports", "");
    const where = { tenantId, moduleId, scope: kvScope };
    const [rows, total] = await Promise.all([
      client.extKv.findMany({
        where,
        select: { value: true },
        orderBy: [{ createdAt: "desc" }, { key: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      client.extKv.count({ where }),
    ]);
    return { items: rows.map(({ value }) => ExpenseClaimExportSummarySchema.parse(value)), total };
  }

  async similar(
    scope: ClaimScope,
    exceptId: string,
    { sha256, facts }: SimilarClaims,
    {
      includeApprovedHistory,
      afterId,
      tx,
    }: { includeApprovedHistory?: boolean; afterId?: string; tx?: TransactionContext } = {}
  ) {
    const matches: Prisma.ExtKvWhereInput[] = [
      ...sha256.flatMap((hash) => [
        contains("receipts", { sha256: hash }),
        contains("submissions", { receipts: [{ sha256: hash }] }),
      ]),
      ...facts.flatMap((fact) => [
        contains("submissions", { facts: fact }),
        {
          AND: [
            field("draft.amountCents", fact.amountCents),
            field("draft.currency", fact.currency),
            field("draft.expenseDate", fact.expenseDate),
          ],
        },
      ]),
    ];
    if (!matches.length) {
      return [];
    }
    const { tenantId, scope: kvScope } = keyFor(scope, "records", "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope: kvScope,
        ...(includeApprovedHistory && afterId ? { key: { gt: afterId } } : {}),
        NOT: { key: exceptId },
        OR: matches,
        ...(includeApprovedHistory
          ? { AND: [{ OR: [field("status", "APPROVED"), field("index.approved", true)] }] }
          : {}),
      },
      select: { value: true },
      orderBy: includeApprovedHistory ? { key: "asc" } : [{ createdAt: "desc" }, { key: "asc" }],
      take: 100,
    });
    return rows.map(({ value }) => recordSchema.parse(value) as ExpenseClaimRecord);
  }

  async reading(scope: ClaimScope, receiptId: string) {
    const row = await this.kv.get(keyFor(scope, "readings", receiptId));
    return row ? (readingSchema.parse(row.value) as StoredReading) : null;
  }

  async saveReading(scope: ClaimScope, receiptId: string, reading: StoredReading) {
    await this.kv.set({ ...keyFor(scope, "readings", receiptId), value: reading });
  }

  async settings(scope: ClaimScope, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "settings", "review"), tx);
    return row ? (settingsSchema.parse(row.value) as ClaimReviewSettingsRecord) : null;
  }

  async saveSettings(
    scope: ClaimScope,
    settings: ClaimReviewSettingsRecord,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, "settings", "review"), value: settings }, tx);
  }

  async saveReplay(scope: ClaimScope, key: string, replay: ClaimReplay, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, "commands", key), value: replay }, tx);
  }
}
