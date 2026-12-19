import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { Prisma } from "@prisma/client";
import {
  CrmMailBatchRecipientStatusSchema,
  CrmMailBatchStatusSchema,
  type CrmMailBatchCounts,
  type CrmMailBatchRecipientStatus,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  emptyMailBatchCounts,
  type MailBatchRepositoryPort,
  type MailBatchScope,
  type StoredMailBatch,
  type StoredMailBatchRecipient,
} from "../../application/ports/mail-batch-repository.port";

type BatchRow = Prisma.CrmMailBatchGetPayload<object>;
type RecipientRow = Prisma.CrmMailBatchRecipientGetPayload<object>;

const toBatch = (row: BatchRow): StoredMailBatch => ({
  ...row,
  status: CrmMailBatchStatusSchema.parse(row.status),
});

const toRecipient = (row: RecipientRow): StoredMailBatchRecipient => ({
  id: row.id,
  tenantId: row.tenantId,
  workspaceId: row.workspaceId,
  batchId: row.batchId,
  partyId: row.partyId,
  email: row.email,
  status: CrmMailBatchRecipientStatusSchema.parse(row.status),
  attempts: row.attempts,
  leaseUntil: row.leaseUntil,
  providerMessageId: row.providerMessageId,
  sentAt: row.sentAt,
});

/**
 * Report buckets. A delivered, bounced, complained or unsubscribed message was sent first, so
 * those also count as sent.
 */
const bucket: Record<CrmMailBatchRecipientStatus, Array<keyof CrmMailBatchCounts>> = {
  PENDING: ["pending"],
  SENDING: ["pending"],
  SENT: ["sent"],
  DELIVERED: ["sent", "delivered"],
  FAILED: ["failed"],
  BOUNCED: ["sent", "bounced"],
  COMPLAINED: ["sent", "complained"],
  UNSUBSCRIBED: ["sent", "unsubscribed"],
  SKIPPED_SUPPRESSED: ["skippedSuppressed"],
  SKIPPED_NOT_PERMITTED: ["skippedNotPermitted"],
  SKIPPED_NO_EMAIL: ["skippedNoEmail"],
  CANCELED: ["canceled"],
};

/** Callers may pass a wider actor object; only the scope keys reach queries. */
const only = (scope: MailBatchScope) => ({
  tenantId: scope.tenantId,
  workspaceId: scope.workspaceId,
});

@Injectable()
export class PrismaMailBatchRepository implements MailBatchRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findByKey(scope: MailBatchScope, key: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmMailBatch.findUnique({
      where: {
        tenantId_workspaceId_idempotencyKey: { ...only(scope), idempotencyKey: key },
      },
    });
    return row ? toBatch(row) : null;
  }

  async create(value: Parameters<MailBatchRepositoryPort["create"]>[0], tx: TransactionContext) {
    return toBatch(await getPrismaClient(this.prisma, tx).crmMailBatch.create({ data: value }));
  }

  async findById(scope: MailBatchScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmMailBatch.findFirst({
      where: { ...only(scope), id },
    });
    return row ? toBatch(row) : null;
  }

  async list(scope: MailBatchScope) {
    const rows = await this.prisma.crmMailBatch.findMany({
      where: only(scope),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return rows.map(toBatch);
  }

  async lock(scope: MailBatchScope, id: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.mail.batch", scope.tenantId, scope.workspaceId, id])},0))::text`;
  }

  async update(
    scope: MailBatchScope,
    id: string,
    patch: Parameters<MailBatchRepositoryPort["update"]>[2],
    tx?: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx).crmMailBatch.updateMany({
      where: { ...only(scope), id },
      data: patch,
    });
  }

  async counts(scope: MailBatchScope, batchIds: string[]) {
    const result = new Map(batchIds.map((id) => [id, emptyMailBatchCounts()]));
    if (!batchIds.length) {
      return result;
    }
    const groups = await this.prisma.crmMailBatchRecipient.groupBy({
      by: ["batchId", "status"],
      where: { ...only(scope), batchId: { in: batchIds } },
      _count: { _all: true },
    });
    for (const group of groups) {
      const counts = result.get(group.batchId);
      const status = CrmMailBatchRecipientStatusSchema.safeParse(group.status);
      if (!counts || !status.success) {
        continue;
      }
      counts.recipients += group._count._all;
      for (const key of bucket[status.data]) {
        counts[key] += group._count._all;
      }
    }
    return result;
  }

  async addRecipients(
    scope: MailBatchScope,
    batchId: string,
    rows: Array<{ partyId: string; email: string | null; status: CrmMailBatchRecipientStatus }>,
    tx: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, tx);
    for (let index = 0; index < rows.length; index += 1000) {
      await client.crmMailBatchRecipient.createMany({
        data: rows.slice(index, index + 1000).map((row) => ({ ...only(scope), batchId, ...row })),
        skipDuplicates: true,
      });
    }
  }

  async claim(
    scope: MailBatchScope,
    batchId: string,
    limit: number,
    leaseUntil: Date,
    tx: TransactionContext
  ) {
    const rows = await getPrismaClient(this.prisma, tx).$queryRaw<RecipientRow[]>`
      UPDATE crm."CrmMailBatchRecipient" AS r
      SET status = 'SENDING', attempts = r.attempts + 1, "leaseUntil" = ${leaseUntil},
          "updatedAt" = now()
      WHERE r.id IN (
        SELECT id FROM crm."CrmMailBatchRecipient"
        WHERE "tenantId" = ${scope.tenantId} AND "workspaceId" = ${scope.workspaceId}
          AND "batchId" = ${batchId} AND status = 'PENDING'
        ORDER BY "createdAt", id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING r.*`;
    return rows.map(toRecipient);
  }

  async lastSentAt(scope: MailBatchScope, batchId: string, tx: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmMailBatchRecipient.aggregate({
      where: { ...only(scope), batchId },
      _max: { sentAt: true },
    });
    return row._max.sentAt ?? null;
  }

  async hasInFlight(scope: MailBatchScope, batchId: string, tx: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmMailBatchRecipient.findFirst({
      where: { ...only(scope), batchId, status: "SENDING" },
      select: { id: true },
    });
    return row !== null;
  }

  async expiredLeases(scope: MailBatchScope, batchId: string, now: Date, tx: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).crmMailBatchRecipient.findMany({
      where: { ...only(scope), batchId, status: "SENDING", leaseUntil: { lte: now } },
      take: 500,
    });
    return rows.map(toRecipient);
  }

  async updateRecipient(
    scope: MailBatchScope,
    id: string,
    patch: Parameters<MailBatchRepositoryPort["updateRecipient"]>[2],
    from?: CrmMailBatchRecipientStatus[],
    tx?: TransactionContext
  ) {
    const result = await getPrismaClient(this.prisma, tx).crmMailBatchRecipient.updateMany({
      where: { ...only(scope), id, ...(from ? { status: { in: from } } : {}) },
      data: patch,
    });
    return result.count > 0;
  }

  async findRecipient(scope: MailBatchScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmMailBatchRecipient.findFirst({
      where: { ...only(scope), id },
    });
    return row ? toRecipient(row) : null;
  }

  async findRecipientByProviderMessageId(providerMessageId: string) {
    const rows = await this.prisma.crmMailBatchRecipient.findMany({
      where: { providerMessageId },
      take: 2,
    });
    // An ID that is not unique cannot be attributed safely.
    return rows.length === 1 ? toRecipient(rows[0]) : null;
  }

  async openRecipients(scope: MailBatchScope, batchId: string) {
    return this.prisma.crmMailBatchRecipient.count({
      where: { ...only(scope), batchId, status: { in: ["PENDING", "SENDING"] } },
    });
  }

  async cancelPending(scope: MailBatchScope, batchId: string, tx: TransactionContext) {
    const result = await getPrismaClient(this.prisma, tx).crmMailBatchRecipient.updateMany({
      where: { ...only(scope), batchId, status: "PENDING" },
      data: { status: "CANCELED" },
    });
    return result.count;
  }
}
