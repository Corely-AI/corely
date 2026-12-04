import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class SequenceScheduleQuery {
  constructor(private readonly prisma: PrismaService) {}

  listDue(now: Date, maxItems: number) {
    return this.prisma.sequenceEnrollment.findMany({
      where: {
        status: "ACTIVE",
        nextExecutionAt: { lte: now },
      },
      include: {
        sequence: {
          include: {
            steps: {
              orderBy: { stepOrder: "asc" },
              select: {
                id: true,
                stepOrder: true,
              },
            },
          },
        },
      },
      orderBy: { nextExecutionAt: "asc" },
      take: maxItems,
    });
  }

  findTenant(enrollmentId: string) {
    return this.prisma.sequenceEnrollment.findUnique({
      where: { id: enrollmentId },
      select: { tenantId: true },
    });
  }
}
