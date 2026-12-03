import { Prisma } from "@prisma/client";
import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { PartyCompanyPort } from "../../application/ports/party-company.port";

@Injectable()
export class PrismaPartyCompanyAdapter implements PartyCompanyPort {
  constructor(private readonly prisma: PrismaService) {}
  async lock(tenantId: string, partyIds: string[], tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT id FROM crm."Party"
      WHERE "tenantId" = ${tenantId} AND id IN (${Prisma.join([...new Set(partyIds)].sort())})
      ORDER BY id FOR UPDATE
    `;
  }
  async list(tenantId: string, personId: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).partyRelationship.findMany({
      where: {
        tenantId,
        fromPartyId: personId,
        type: "WORKS_FOR",
        toParty: { tenantId, kind: "ORGANIZATION" },
      },
      include: { toParty: { include: { mergedInto: true } } },
      orderBy: { toPartyId: "asc" },
    });
    const canonical = [
      ...new Map(
        rows.map(({ toParty }) => {
          const current = toParty.mergedInto ?? toParty;
          return [current.id, current] as const;
        })
      ).values(),
    ];
    return canonical.map((toParty) => ({
      id: toParty.id,
      displayName: toParty.displayName,
      archivedAt: toParty.archivedAt?.toISOString() ?? null,
    }));
  }
  async set(tenantId: string, personId: string, companyId: string | null, tx: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    await client.partyRelationship.deleteMany({
      where: {
        tenantId,
        fromPartyId: personId,
        type: "WORKS_FOR",
        ...(companyId ? { toPartyId: { not: companyId } } : {}),
      },
    });
    if (companyId) {
      await client.partyRelationship.upsert({
        where: {
          tenantId_fromPartyId_toPartyId_type: {
            tenantId,
            fromPartyId: personId,
            toPartyId: companyId,
            type: "WORKS_FOR",
          },
        },
        create: { tenantId, fromPartyId: personId, toPartyId: companyId, type: "WORKS_FOR" },
        update: {},
      });
    }
  }
}
