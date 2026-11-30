import { Injectable, Inject } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";

@Injectable()
export class FinanceMcpApprovalLock {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async acquire(key: string, tx: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }
}
