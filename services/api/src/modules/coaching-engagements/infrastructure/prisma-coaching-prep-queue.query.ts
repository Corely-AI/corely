import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { Prisma } from "@prisma/client";

@Injectable()
export class CoachingPrepQueueQuery {
  constructor(private readonly prisma: PrismaService) {}

  list(limit: number, now = new Date()) {
    return this.prisma.coachingSession.findMany({
      where: {
        status: "scheduled",
        startAt: { gt: now },
        prepRequestedAt: null,
        prepSubmittedAt: null,
        engagement: {
          archivedAt: null,
          AND: [
            { OR: [{ paymentStatus: "captured" }, { offer: { paymentRequired: false } }] },
            { OR: [{ contractStatus: "signed" }, { offer: { contractRequired: false } }] },
          ],
          offer: {
            prepFormTemplateJson: { not: Prisma.AnyNull },
          },
        },
      },
      orderBy: { startAt: "asc" },
      take: limit,
      select: {
        id: true,
        tenantId: true,
        workspaceId: true,
      },
    });
  }
}
