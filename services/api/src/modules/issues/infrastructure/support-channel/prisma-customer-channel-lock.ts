import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";

@Injectable()
export class PrismaCustomerChannelLock {
  constructor(private readonly prisma: PrismaService) {}

  async lock(parts: string[], tx: TransactionContext) {
    const key = JSON.stringify(["customer-channel", ...parts]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}
