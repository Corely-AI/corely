import { getPrismaClient, PrismaService } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import type { OpeningBalanceLock } from "../../application/services/opening-balances.service";

@Injectable()
export class PrismaOpeningBalanceLock implements OpeningBalanceLock {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort
  ) {}

  withLedger<T>(
    tenantId: string,
    postingDate: string,
    task: (tx: TransactionContext) => Promise<T>
  ) {
    return this.unitOfWork.withinTransaction(async (tx) => {
      const client = getPrismaClient(this.prisma, tx);
      await client.$queryRaw`SELECT id FROM accounting."AccountingSettings" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
      await client.$queryRaw`SELECT id FROM accounting."AccountingPeriod" WHERE "tenantId" = ${tenantId} AND CAST(${postingDate} AS date) BETWEEN "startDate" AND "endDate" FOR UPDATE`;
      return task(tx);
    });
  }
}
