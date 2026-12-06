import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import { type TransactionContext } from "@corely/kernel";

@Injectable()
export class VerifiedCustomerLookup {
  constructor(private readonly prisma: PrismaService) {}

  async findExactMatches(tenantId: string, address: string, tx: TransactionContext) {
    return getPrismaClient(this.prisma, tx).party.findMany({
      where: {
        tenantId,
        archivedAt: null,
        roles: { some: { role: "CUSTOMER" } },
        contactPoints: { some: { type: "EMAIL", value: { equals: address, mode: "insensitive" } } },
      },
      select: { id: true },
      take: 2,
    });
  }
}
