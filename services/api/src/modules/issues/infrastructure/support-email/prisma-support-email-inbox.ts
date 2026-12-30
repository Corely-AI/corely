import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { SupportEmailIntakeReasonSchema } from "@corely/contracts";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Prisma, type SupportEmailReceipt as ReceiptRow } from "@prisma/client";
import {
  supportEmailPayloadSchema,
  type SupportEmailInboxStore,
  type SupportEmailReceipt,
  type SupportEmailReceiptPatch,
} from "../../application/support-email/support-email-inbox.port";
import type { SupportEmailScope } from "../../application/support-email/support-email-store.port";

const scoped = ({ tenantId, workspaceId }: SupportEmailScope) => ({ tenantId, workspaceId });

function toReceipt(row: ReceiptRow): SupportEmailReceipt {
  return {
    ...row,
    reason: row.reason === null ? null : SupportEmailIntakeReasonSchema.parse(row.reason),
    payload: row.payload === null ? null : supportEmailPayloadSchema.parse(row.payload),
  };
}

@Injectable()
export class PrismaSupportEmailInbox implements SupportEmailInboxStore {
  constructor(private readonly prisma: PrismaService) {}

  async admit(scope: SupportEmailScope, emailId: string, tx: TransactionContext) {
    const id = randomUUID();
    const { count } = await getPrismaClient(this.prisma, tx).supportEmailReceipt.createMany({
      data: { ...scoped(scope), id, providerEmailId: emailId },
      skipDuplicates: true,
    });
    return count === 1 ? id : null;
  }

  async get(scope: SupportEmailScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).supportEmailReceipt.findFirst({
      where: { ...scoped(scope), id },
    });
    return row && toReceipt(row);
  }

  async change(
    scope: SupportEmailScope,
    id: string,
    revision: number,
    patch: SupportEmailReceiptPatch,
    tx: TransactionContext
  ) {
    const { payload, ...fields } = patch;
    const { count } = await getPrismaClient(this.prisma, tx).supportEmailReceipt.updateMany({
      where: { ...scoped(scope), id, revision },
      data: {
        ...fields,
        ...(payload !== undefined ? { payload: payload ?? Prisma.DbNull } : {}),
        revision: { increment: 1 },
      },
    });
    return count === 1;
  }

  async review(scope: SupportEmailScope, offset: number, limit: number) {
    const rows = await this.prisma.supportEmailReceipt.findMany({
      where: { ...scoped(scope), status: { in: ["FAILED", "PAUSED", "QUARANTINED", "PENDING"] } },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: limit,
    });
    return rows.map(toReceipt);
  }

  appliedMessageCount(scope: SupportEmailScope, ticketId: string, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).supportEmailReceipt.count({
      where: { ...scoped(scope), ticketId, status: "APPLIED" },
    });
  }

  async conversation(scope: SupportEmailScope, ticketId: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).supportEmailReceipt.findMany({
      where: { ...scoped(scope), ticketId, status: "APPLIED" },
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    });
    return rows.map(toReceipt);
  }

  async latestApplied(
    scope: SupportEmailScope,
    ticketId: string,
    take: number,
    tx?: TransactionContext
  ) {
    const rows = await getPrismaClient(this.prisma, tx).supportEmailReceipt.findMany({
      where: { ...scoped(scope), ticketId, status: "APPLIED" },
      // The final receipt update commits with the conversation change. A delayed
      // receipt can become visible after a later-arriving one has been answered.
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take,
    });
    return rows.map(toReceipt);
  }

  references(scope: SupportEmailScope, messageIds: readonly string[], tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).supportEmailThreadReference.findMany({
      where: { ...scoped(scope), messageId: { in: [...messageIds] } },
      select: { messageId: true, ticketId: true },
    });
  }

  async registerReference(
    scope: SupportEmailScope,
    ticketId: string,
    messageId: string,
    tx: TransactionContext
  ) {
    const { count } = await getPrismaClient(this.prisma, tx).supportEmailThreadReference.createMany(
      {
        data: { ...scoped(scope), ticketId, messageId },
        skipDuplicates: true,
      }
    );
    return count === 1;
  }
}
