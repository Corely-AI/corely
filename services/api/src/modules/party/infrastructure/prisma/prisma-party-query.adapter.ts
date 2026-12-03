import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { PartyDto } from "@corely/contracts";
import {
  PartyQueryPort,
  PartyLifecycleTransitionDTO,
} from "../../application/ports/party-query.port";

@Injectable()
export class PrismaPartyQueryAdapter implements PartyQueryPort {
  constructor(private readonly prisma: PrismaService) {}

  async identityExists(
    tenantId: string,
    partyId: string,
    tx?: TransactionContext
  ): Promise<boolean> {
    const party = await getPrismaClient(this.prisma, tx).party.findFirst({
      where: { tenantId, id: partyId },
      select: { id: true },
    });
    return !!party;
  }

  async hasMatchingEmail(
    tenantId: string,
    email: string,
    tx?: TransactionContext
  ): Promise<boolean> {
    const match = await getPrismaClient(this.prisma, tx).contactPoint.findFirst({
      where: {
        tenantId,
        type: "EMAIL",
        value: { equals: email.trim(), mode: "insensitive" },
        party: { roles: { some: { role: { in: ["CUSTOMER", "CONTACT"] } } } },
      },
      select: { id: true },
    });
    return !!match;
  }

  async getSalesIdentity(
    tenantId: string,
    partyId: string,
    tx?: TransactionContext
  ): Promise<PartyDto | null> {
    const party = await getPrismaClient(this.prisma, tx).party.findFirst({
      where: { tenantId, id: partyId, roles: { some: { role: { in: ["CUSTOMER", "CONTACT"] } } } },
      include: { roles: true, contactPoints: { where: { isPrimary: true } } },
    });
    if (!party) {
      return null;
    }
    return {
      id: party.id,
      tenantId: party.tenantId,
      kind: party.kind,
      displayName: party.displayName,
      firstName: party.firstName,
      lastName: party.lastName,
      organizationName: party.organizationName,
      roles: party.roles.map(({ role }) => role),
      notes: party.notes,
      tags: party.tags,
      vatId: party.vatId,
      email: party.contactPoints.find((point) => point.type === "EMAIL")?.value,
      phone: party.contactPoints.find((point) => point.type === "PHONE")?.value,
      lifecycleStatus: party.lifecycleStatus,
      archivedAt: party.archivedAt?.toISOString() ?? null,
      createdAt: party.createdAt.toISOString(),
      updatedAt: party.updatedAt.toISOString(),
    };
  }

  async getLifecycleHistory(
    tenantId: string,
    partyId: string
  ): Promise<PartyLifecycleTransitionDTO[]> {
    const rows = await (this.prisma as any).partyLifecycleTransition.findMany({
      where: { tenantId, partyId },
      orderBy: { changedAt: "desc" },
    });

    return rows.map((row) => ({
      id: row.id,
      fromStatus: row.fromStatus as any,
      toStatus: row.toStatus as any,
      reason: row.reason,
      changedByUserId: row.changedByUserId,
      changedAt: row.changedAt,
    }));
  }
}
