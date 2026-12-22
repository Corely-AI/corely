import { searchSalesIdentityIds } from "./prisma-sales-identity-search";
import type { PartyKind, PartyRoleType } from "@corely/contracts";
import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { Prisma } from "@prisma/client";
import type { TransactionContext } from "@corely/kernel";
import { ValidationError } from "@corely/kernel";
import type { ListCrmIdentities, PartyDto } from "@corely/contracts";
import {
  PartyQueryPort,
  PartyLifecycleTransitionDTO,
  type SalesAudienceMember,
  type SalesIdentityScope,
} from "../../application/ports/party-query.port";

@Injectable()
export class PrismaPartyQueryAdapter implements PartyQueryPort {
  constructor(private readonly prisma: PrismaService) {}

  searchSalesIdentityIds(tenantId: string, kind: PartyKind, query: string, limit: number) {
    return searchSalesIdentityIds(this.prisma, tenantId, kind, query, limit);
  }

  async identityGroupIds(tenantId: string, id: string, tx?: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    const record = await client.party.findFirst({
      where: { tenantId, id },
      select: { id: true, mergedIntoPartyId: true },
    });
    if (!record) {
      return [];
    }
    const rootId = record.mergedIntoPartyId ?? record.id;
    const aliases = await client.party.findMany({
      where: { tenantId, mergedIntoPartyId: rootId },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    return [rootId, ...aliases.map((row) => row.id)];
  }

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

  async hasRoles(
    tenantId: string,
    partyId: string,
    roles: readonly PartyRoleType[],
    tx?: TransactionContext
  ): Promise<boolean> {
    const party = await getPrismaClient(this.prisma, tx).party.findFirst({
      where: {
        tenantId,
        id: partyId,
        AND: roles.map((role) => ({ roles: { some: { role, tenantId } } })),
      },
      select: { id: true },
    });
    return !!party;
  }

  async findPeopleByEmail(tenantId: string, email: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).party.findMany({
      where: {
        tenantId,
        kind: "INDIVIDUAL",
        archivedAt: null,
        roles: { some: { role: { in: ["CUSTOMER", "CONTACT"] } } },
        contactPoints: {
          some: { tenantId, type: "EMAIL", value: { equals: email, mode: "insensitive" } },
        },
      },
      select: { id: true },
      take: 2,
    });
    return rows.map(({ id }) => id);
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
    return toSalesIdentity(party);
  }

  private salesWhere(
    tenantId: string,
    input: Omit<ListCrmIdentities, "cursor" | "pageSize" | "includeCount">,
    scope: SalesIdentityScope = {}
  ): Prisma.PartyWhereInput {
    const tags = [...new Set(input.tags ?? [])];
    const ids: Prisma.StringFilter = {
      ...(scope.restrictIds ? { in: scope.restrictIds } : {}),
      ...(scope.excludeIds?.length ? { notIn: scope.excludeIds } : {}),
    };
    return {
      tenantId,
      kind: input.kind,
      roles: { some: { role: { in: ["CUSTOMER", "CONTACT"] } } },
      ...(input.includeArchived ? {} : { archivedAt: null }),
      ...(input.q ? { displayName: { contains: input.q, mode: "insensitive" } } : {}),
      ...(tags.length
        ? { tags: input.tagMatch === "all" ? { hasEvery: tags } : { hasSome: tags } }
        : {}),
      ...(Object.keys(ids).length ? { id: ids } : {}),
    };
  }

  async listSalesIdentities(
    tenantId: string,
    input: ListCrmIdentities,
    scope?: SalesIdentityScope
  ) {
    const where = this.salesWhere(tenantId, input, scope);
    if (
      input.cursor &&
      !(await this.prisma.party.findFirst({
        where: { ...where, id: input.cursor },
        select: { id: true },
      }))
    ) {
      throw new ValidationError("Invalid identity cursor");
    }
    const rows = await this.prisma.party.findMany({
      where,
      include: { roles: true, contactPoints: { where: { isPrimary: true } } },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: input.pageSize + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, input.pageSize);
    const identities = page.map(toSalesIdentity);
    return {
      items: identities,
      nextCursor: rows.length > input.pageSize ? (page.at(-1)?.id ?? null) : null,
      ...(input.includeCount ? { total: await this.prisma.party.count({ where }) } : {}),
    };
  }

  async listSalesAudience(
    tenantId: string,
    input: Omit<ListCrmIdentities, "cursor" | "pageSize" | "includeCount">,
    scope: SalesIdentityScope,
    limit: number
  ): Promise<SalesAudienceMember[]> {
    const rows = await this.prisma.party.findMany({
      where: this.salesWhere(tenantId, input, scope),
      select: {
        id: true,
        displayName: true,
        firstName: true,
        lastName: true,
        organizationName: true,
        contactPoints: {
          where: { type: "EMAIL", isPrimary: true },
          select: { value: true },
          take: 1,
        },
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: limit + 1,
    });
    return rows.map(({ contactPoints, ...row }) => ({
      ...row,
      email: contactPoints[0]?.value?.trim() || null,
    }));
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

const toSalesIdentity = (
  party: Prisma.PartyGetPayload<{ include: { roles: true; contactPoints: true } }>
): PartyDto => ({
  id: party.id,
  tenantId: party.tenantId,
  kind: party.kind,
  displayName: party.displayName,
  firstName: party.firstName,
  lastName: party.lastName,
  organizationName: party.organizationName,
  jobTitle: party.jobTitle,
  department: party.department,
  industry: party.industry,
  website: party.website,
  roles: party.roles.map(({ role }) => role),
  notes: party.notes,
  tags: party.tags,
  vatId: party.vatId,
  email: party.contactPoints.find((point) => point.type === "EMAIL")?.value,
  phone: party.contactPoints.find((point) => point.type === "PHONE")?.value,
  lifecycleStatus: party.lifecycleStatus,
  archivedAt: party.archivedAt?.toISOString() ?? null,
  mergedIntoPartyId: party.mergedIntoPartyId,
  mergedAt: party.mergedAt?.toISOString() ?? null,
  createdAt: party.createdAt.toISOString(),
  updatedAt: party.updatedAt.toISOString(),
});
