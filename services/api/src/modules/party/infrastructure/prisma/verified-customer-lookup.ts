import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import { type TransactionContext } from "@corely/kernel";

@Injectable()
export class VerifiedCustomerLookup {
  constructor(private readonly prisma: PrismaService) {}

  async lockEmail(tenantId: string, address: string, tx: TransactionContext): Promise<void> {
    const key = JSON.stringify(["party.verified-customer-email", tenantId, address.toLowerCase()]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }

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
