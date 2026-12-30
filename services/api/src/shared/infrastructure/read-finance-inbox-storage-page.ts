import type { PrismaService } from "@corely/data";
import { Prisma } from "@prisma/client";
import type { FinanceInboxPosition } from "../finance-inbox/finance-inbox-source";

// An existing snapshot keeps the scoped cursor anchor and its ordered page consistent.
export function readFinanceInboxStoragePage<T>(
  prisma: PrismaService,
  after: FinanceInboxPosition | undefined,
  read: (client: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return after
    ? prisma.$transaction(read, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    : read(prisma);
}
