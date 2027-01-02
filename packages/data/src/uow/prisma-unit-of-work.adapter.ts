import { Injectable } from "@nestjs/common";
import { UnitOfWorkPort, TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import { withOutboxDispatch } from "./outbox-after-commit";
import { PrismaService } from "../prisma/prisma.service";

/**
 * Prisma implementation of UnitOfWorkPort.
 * Wraps operations in a Prisma transaction and passes the transaction client to repositories.
 */
@Injectable()
export class PrismaUnitOfWork implements UnitOfWorkPort {
  constructor(private readonly prisma: PrismaService) {}

  async withinTransaction<T>(
    fn: (tx: TransactionContext) => Promise<T>,
    options?: { timeoutMs?: number }
  ): Promise<T> {
    return withOutboxDispatch(
      (run) =>
        this.prisma.$transaction(
          (client) => run(client as unknown as TransactionContext),
          options?.timeoutMs === undefined ? undefined : { timeout: options.timeoutMs }
        ),
      fn
    );
  }
}

/**
 * Type guard to check if a value is a Prisma transaction client.
 * Used internally by repositories to work with or without transactions.
 */
export type PrismaTransactionClient = Prisma.TransactionClient;

/**
 * Helper to extract Prisma client from transaction context or use default.
 */
export function getPrismaClient(prisma: PrismaService, tx?: TransactionContext): PrismaService {
  if (tx) {
    return tx as unknown as PrismaService;
  }
  return prisma;
}
