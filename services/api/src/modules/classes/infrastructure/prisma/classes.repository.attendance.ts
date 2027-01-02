import type { PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { joinTransaction } from "./classes.repository.utils";
import type { ClassAttendanceEntity } from "../../domain/entities/classes.entities";
import { toClassAttendance } from "./prisma.mappers";

export const listAttendanceBySession = async (
  prisma: PrismaService,
  tenantId: string,
  workspaceId: string,
  sessionId: string
): Promise<ClassAttendanceEntity[]> => {
  const rows = await prisma.classAttendance.findMany({
    where: { tenantId, workspaceId, sessionId },
  });
  return rows.map(toClassAttendance);
};

export const bulkUpsertAttendance = async (
  prisma: PrismaService,
  tenantId: string,
  workspaceId: string,
  sessionId: string,
  items: ClassAttendanceEntity[],
  joined?: TransactionContext
): Promise<ClassAttendanceEntity[]> => {
  return joinTransaction(prisma, joined, async (tx) => {
    const saved: ClassAttendanceEntity[] = [];
    for (const item of items) {
      const row = await tx.classAttendance.upsert({
        where: {
          tenantId_sessionId_enrollmentId: {
            tenantId,
            sessionId,
            enrollmentId: item.enrollmentId,
          },
        },
        update: {
          status: item.status,
          billable: item.billable,
          note: item.note ?? undefined,
          updatedAt: item.updatedAt,
        },
        create: {
          id: item.id,
          tenantId,
          workspaceId,
          sessionId,
          enrollmentId: item.enrollmentId,
          status: item.status,
          billable: item.billable,
          note: item.note ?? undefined,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        },
      });
      saved.push(toClassAttendance(row));
    }
    return saved;
  });
};
