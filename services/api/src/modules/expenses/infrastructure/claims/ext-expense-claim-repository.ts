import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService } from "@corely/data";
import {
  ExpenseClaimDraftSchema,
  ExpenseClaimEventSchema,
  ExpenseClaimLimitSchema,
  ExpenseClaimReceiptSchema,
  ExpenseClaimStatusSchema,
  ExpenseClaimSubmissionSchema,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  ExpenseClaimRepository,
  type ClaimListFilter,
  type ClaimReplay,
  type ClaimReviewSettingsRecord,
  type ClaimScope,
} from "../../application/claims/claim-repository.port";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";

// ext.kv layout (moduleId "expenses.claims", scope "workspace:<workspaceId>:<bucket>"):
//   records   key <claimId>        ExpenseClaimRecord
//   commands  key <command hash>   ClaimReplay
//   settings  key "review"         ClaimReviewSettingsRecord
const moduleId = "expenses.claims";
const keyFor = (scope: ClaimScope, bucket: string, key: string) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `workspace:${scope.workspaceId}:${bucket}`,
  key,
});

const recordSchema = z.object({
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
  lastCommand: z.object({ key: z.string(), fingerprint: z.string() }),
});
const replaySchema = z.object({ fingerprint: z.string(), record: recordSchema });

const field = (path: string, equals: string): Prisma.ExtKvWhereInput => ({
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
    const lock = JSON.stringify([moduleId, scope.tenantId, scope.workspaceId]);
    return this.prisma.$transaction(
      async (client) => {
        await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
        return work(client as unknown as TransactionContext);
      },
      { timeout: 15000 }
    );
  }

  async get(scope: ClaimScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "records", id), tx);
    return row ? (recordSchema.parse(row.value) as ExpenseClaimRecord) : null;
  }

  async save(scope: ClaimScope, record: ExpenseClaimRecord, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, "records", record.id), value: record }, tx);
  }

  async list(scope: ClaimScope, filter: ClaimListFilter) {
    const { tenantId, scope: kvScope } = keyFor(scope, "records", "");
    const { audience, status, page, pageSize } = filter;
    const conditions: Prisma.ExtKvWhereInput[] =
      audience.kind === "claimant"
        ? [field("claimantUserId", audience.userId)]
        : [
            field("approval.reviewerUserId", audience.userId),
            { NOT: field("claimantUserId", audience.userId) },
            { NOT: field("status", "DRAFT") },
            { NOT: field("status", "WITHDRAWN") },
          ];
    if (status) {
      conditions.push(field("status", status));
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
