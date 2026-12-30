import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  supportEmailReplyRecordSchema,
  type ReplyScope,
  type SupportEmailReplyRecord,
  type SupportEmailReplyStore,
} from "../../application/support-email/support-email-reply.port";

const moduleId = "issues";
const settings = ({ tenantId, workspaceId, ticketId }: ReplyScope) => ({
  tenantId,
  moduleId,
  scope: `workspace:${workspaceId}:email-replies:${ticketId}`,
});

@Injectable()
export class PrismaSupportEmailReplyStore implements SupportEmailReplyStore {
  constructor(private readonly prisma: PrismaService) {}

  async locate(id: string): Promise<ReplyScope | null> {
    // The signed provider tag is the opaque primary key. Subsequent reads verify scope.
    const row = await this.prisma.extKv.findUnique({
      where: { id, moduleId, key: id },
      select: { tenantId: true, scope: true },
    });
    const match = row && /^workspace:(.+):email-replies:([^:]+)$/.exec(row.scope);
    return row && match
      ? { tenantId: row.tenantId, workspaceId: match[1], ticketId: match[2] }
      : null;
  }

  async list(scope: ReplyScope, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: settings(scope),
      orderBy: { createdAt: "desc" },
    });
    return rows.map(({ value }) => supportEmailReplyRecordSchema.parse(value));
  }

  async get(scope: ReplyScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).extKv.findUnique({
      where: { id, key: id, ...settings(scope) },
    });
    return row ? supportEmailReplyRecordSchema.parse(row.value) : null;
  }

  async insert(scope: ReplyScope, reply: SupportEmailReplyRecord, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: { id: reply.id, key: reply.id, ...settings(scope), value: reply },
    });
  }

  async save(scope: ReplyScope, reply: SupportEmailReplyRecord, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.update({
      where: { id: reply.id, key: reply.id, ...settings(scope) },
      data: { value: reply },
    });
  }
}
