import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { PublicCoachingScopeQuery } from "../../application/ports/public-coaching-scope-query.port";

@Injectable()
export class PrismaPublicCoachingScopeQuery implements PublicCoachingScopeQuery {
  constructor(private readonly prisma: PrismaService) {}

  findEngagementScope(engagementId: string) {
    return this.prisma.coachingEngagement.findUnique({
      where: { id: engagementId },
      select: { tenantId: true, workspaceId: true },
    });
  }

  findSessionScope(sessionId: string) {
    return this.prisma.coachingSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true, workspaceId: true },
    });
  }
}
