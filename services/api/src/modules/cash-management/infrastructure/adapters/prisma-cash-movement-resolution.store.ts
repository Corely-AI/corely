import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { Prisma } from "@prisma/client";
import { CashMovementResolutionStore } from "../../application/ports/cash-movement-resolution.store";

@Injectable()
export class PrismaCashMovementResolutionStore implements CashMovementResolutionStore {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: Parameters<CashMovementResolutionStore["create"]>[0]): Promise<void> {
    const { extraction, ...context } = input;
    await this.prisma.cashMovementResolution.create({
      data: { ...context, extractionJson: extraction, status: "PENDING", version: 1 },
    });
  }

  findById(id: string, tx: TransactionContext) {
    return getPrismaClient(this.prisma, tx).cashMovementResolution.findUnique({ where: { id } });
  }

  async consume(
    id: string,
    version: number,
    answer: Record<string, unknown>,
    tx: TransactionContext
  ): Promise<boolean> {
    const result = await getPrismaClient(this.prisma, tx).cashMovementResolution.updateMany({
      where: { id, version, status: "PENDING" },
      data: {
        status: "CONSUMED",
        consumedAt: new Date(),
        answerJson: answer as Prisma.InputJsonObject,
        version: { increment: 1 },
      },
    });
    return result.count > 0;
  }
}
