import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { SupportScope } from "../../application/ports/support-ticket-repository.port";

@Injectable()
export class PrismaCustomerNoticeState {
  constructor(private readonly prisma: PrismaService) {}

  async lock(scope: SupportScope, tx: TransactionContext) {
    const key = JSON.stringify(["customer-support-notices", scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  openWork(scope: SupportScope, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).issue.findMany({
      where: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        supportKind: "CUSTOMER",
        status: { in: ["NEW", "IN_PROGRESS", "WAITING", "REOPENED"] },
      },
      select: {
        id: true,
        status: true,
        version: true,
        supportResponseDueAt: true,
        supportRespondedAt: true,
      },
    });
  }
}
