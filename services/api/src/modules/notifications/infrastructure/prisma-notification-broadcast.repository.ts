import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { NotificationBroadcast as BroadcastRow } from "@prisma/client";
import type {
  BroadcastRecord,
  BroadcastScope,
  NotificationBroadcastRepositoryPort,
} from "../application/ports/notification-broadcast.repository.port";

const toRecord = (row: BroadcastRow): BroadcastRecord => ({
  ...row,
  audienceKind: row.audienceKind === "ALL" ? "ALL" : "SELECTED",
});

@Injectable()
export class PrismaNotificationBroadcastRepository implements NotificationBroadcastRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async saveDraft(
    { tenantId, workspaceId }: BroadcastScope,
    draft: Omit<BroadcastRecord, "sentAt">,
    now: Date
  ): Promise<void> {
    const scope = { tenantId, workspaceId };
    await this.prisma.$transaction([
      this.prisma.notificationBroadcast.deleteMany({
        where: {
          ...scope,
          createdByUserId: draft.createdByUserId,
          sentAt: null,
          expiresAt: { lte: now },
        },
      }),
      this.prisma.notificationBroadcast.create({ data: { ...scope, ...draft, createdAt: now } }),
    ]);
  }

  async claimDraft(
    { tenantId, workspaceId }: BroadcastScope,
    userId: string,
    id: string,
    now: Date,
    tx: TransactionContext
  ): Promise<BroadcastRecord | null> {
    const [row] = await getPrismaClient(this.prisma, tx).notificationBroadcast.updateManyAndReturn({
      where: {
        id,
        tenantId,
        workspaceId,
        createdByUserId: userId,
        sentAt: null,
        expiresAt: { gt: now },
      },
      data: { sentAt: now },
    });
    return row ? toRecord(row) : null;
  }

  async findSent(
    { tenantId, workspaceId }: BroadcastScope,
    userId: string,
    id: string
  ): Promise<BroadcastRecord | null> {
    const row = await this.prisma.notificationBroadcast.findFirst({
      where: { id, tenantId, workspaceId, createdByUserId: userId, sentAt: { not: null } },
    });
    return row ? toRecord(row) : null;
  }

  async listSent({ tenantId, workspaceId }: BroadcastScope, page: number, pageSize: number) {
    const where = { tenantId, workspaceId, sentAt: { not: null } };
    const [rows, total] = await Promise.all([
      this.prisma.notificationBroadcast.findMany({
        where,
        orderBy: [{ sentAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.notificationBroadcast.count({ where }),
    ]);
    return { items: rows.map(toRecord), total };
  }

  async countDelivered({ tenantId, workspaceId }: BroadcastScope, dedupeKeys: string[]) {
    const rows = await this.prisma.notification.findMany({
      where: { tenantId, workspaceId, dedupeKey: { in: dedupeKeys } },
      select: { dedupeKey: true, _count: { select: { recipients: true } } },
    });
    return new Map(rows.map((row) => [row.dedupeKey ?? "", row._count.recipients]));
  }
}
