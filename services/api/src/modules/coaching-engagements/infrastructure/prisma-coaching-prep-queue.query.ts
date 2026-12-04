import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class CoachingPrepQueueQuery {
  constructor(private readonly prisma: PrismaService) {}

  list(limit: number) {
    return this.prisma.coachingSession.findMany({
      where: {
        status: "scheduled",
        prepRequestedAt: null,
        prepSubmittedAt: null,
        engagement: {
          archivedAt: null,
          offer: {
            prepFormTemplateJson: { not: null },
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
