import { getPrismaClient, PrismaService } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import type { AccountingLedgerTransaction } from "../../application/ports/accounting-ledger-transaction.port";

@Injectable()
export class PrismaAccountingLedgerTransaction implements AccountingLedgerTransaction {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort
  ) {}

  readSnapshot<T>(task: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return task(tx as unknown as TransactionContext);
      },
      { isolationLevel: "RepeatableRead" }
    );
  }

  withLedger<T>(
    tenantId: string,
    task: (tx: TransactionContext) => Promise<T>,
    transaction?: TransactionContext
  ): Promise<T> {
    const run = async (tx: TransactionContext) => {
      const client = getPrismaClient(this.prisma, tx);
      // The settings row is the common lock for journal, period, and sequence mutations.
      await client.$queryRaw`SELECT id FROM accounting."AccountingSettings" WHERE "tenantId" = ${tenantId} FOR UPDATE`;
      return task(tx);
    };

    return transaction ? run(transaction) : this.unitOfWork.withinTransaction(run);
  }
}
