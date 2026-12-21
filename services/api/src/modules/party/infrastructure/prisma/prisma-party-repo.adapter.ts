import type { PersonTagPort } from "../../application/ports/person-tag.port";
import type { PartyLifecycleWriter } from "../../application/use-cases/update-party-lifecycle-status.usecase";
import { lockPartyWrite } from "./lock-party-write";
import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient, type PrismaTransactionClient } from "@corely/data";
import { ConflictError, NotFoundError, type TransactionContext } from "@corely/kernel";
import { PartyAggregate } from "../../domain/party.aggregate";
import {
  PartyRepoPort,
  ListCustomersFilters,
  Pagination,
} from "../../application/ports/party-repository.port";
import { PartyRoleType } from "../../domain/party-role";
import { ContactPointType } from "../../domain/contact-point";
import { Address } from "../../domain/address";
import { type PartyLifecycleStatus } from "../../domain/party.aggregate";
import { type PartyKind } from "../../domain/party-kind";

type PartyRoleRow = {
  id: string;
  tenantId: string;
  partyId: string;
  role: PartyRoleType;
};

type ContactPointRow = {
  id: string;
  tenantId: string;
  partyId: string;
  type: ContactPointType;
  value: string;
  platform: string | null;
  label: string | null;
  isPrimary: boolean;
};

type AddressRow = {
  id: string;
  tenantId: string;
  partyId: string;
  type: "BILLING";
  line1: string;
  line2: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
};

type PartyWithRelations = {
  id: string;
  tenantId: string;
  displayName: string;
  vatId: string | null;
  notes: string | null;
  tags: string[];
  lifecycleStatus: PartyLifecycleStatus;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  contactPoints: ContactPointRow[];
  addresses: AddressRow[];
  roles: PartyRoleRow[];
  kind: PartyKind;
  firstName: string | null;
  lastName: string | null;
  organizationName: string | null;
  jobTitle: string | null;
  department: string | null;
  industry: string | null;
  website: string | null;
  birthday: Date | null;
  size: string | null;
};

const toAggregate = (row: PartyWithRelations): PartyAggregate => {
  const billingAddress = row.addresses.find((addr) => addr.type === "BILLING");
  return new PartyAggregate({
    id: row.id,
    tenantId: row.tenantId,
    displayName: row.displayName,
    contactPoints: row.contactPoints.map((cp) => ({
      id: cp.id,
      type: cp.type as ContactPointType,
      value: cp.value,
      platform: (cp.platform as any) ?? undefined,
      label: cp.label ?? null,
      isPrimary: cp.isPrimary,
    })),
    billingAddress: billingAddress
      ? ({
          id: billingAddress.id,
          type: "BILLING",
          line1: billingAddress.line1,
          line2: billingAddress.line2,
          city: billingAddress.city,
          postalCode: billingAddress.postalCode,
          country: billingAddress.country,
        } satisfies Address)
      : null,
    vatId: row.vatId,
    notes: row.notes,
    tags: row.tags ?? [],
    lifecycleStatus: row.lifecycleStatus as PartyLifecycleStatus,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    roles: row.roles.map((role) => role.role as PartyRoleType),
    kind: row.kind,
    firstName: row.firstName,
    lastName: row.lastName,
    organizationName: row.organizationName,
    jobTitle: row.jobTitle,
    department: row.department,
    industry: row.industry,
    website: row.website,
    birthday: row.birthday,
    size: row.size,
  });
};

@Injectable()
export class PrismaPartyRepoAdapter implements PartyRepoPort, PersonTagPort {
  constructor(private readonly prisma: PrismaService) {}

  async appendPersonTag(tenantId: string, id: string, tag: string, tx: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    await lockPartyWrite(client, tenantId, id);
    const person = await client.party.findFirst({
      where: {
        tenantId,
        id,
        kind: "INDIVIDUAL",
        archivedAt: null,
        roles: { some: { role: { in: ["CONTACT", "CUSTOMER"] } } },
      },
      select: { tags: true },
    });
    if (!person) {
      throw new NotFoundError("Active person not found");
    }
    if (person.tags.includes(tag)) {
      return false;
    }
    await client.party.updateMany({ where: { tenantId, id }, data: { tags: { push: tag } } });
    return true;
  }

  async createCustomer(
    tenantId: string,
    party: PartyAggregate,
    transaction?: TransactionContext
  ): Promise<void> {
    if (tenantId !== party.tenantId) {
      throw new Error("Tenant mismatch when creating customer");
    }

    const create = async (tx: PrismaTransactionClient) => {
      await tx.party.create({
        data: {
          id: party.id,
          tenantId: party.tenantId,
          displayName: party.displayName,
          vatId: party.vatId,
          notes: party.notes,
          tags: party.tags,
          lifecycleStatus: party.lifecycleStatus as any,
          archivedAt: party.archivedAt,
          createdAt: party.createdAt,
          updatedAt: party.updatedAt,
          kind: party.kind,
          firstName: party.firstName,
          lastName: party.lastName,
          organizationName: party.organizationName,
          jobTitle: party.jobTitle,
          department: party.department,
          industry: party.industry,
          website: party.website,
          birthday: party.birthday,
          size: party.size,
        } as any,
      });

      if (party.roles.length) {
        await tx.partyRole.createMany({
          data: party.roles.map((role) => ({
            tenantId: party.tenantId,
            partyId: party.id,
            role: role as any,
          })),
        });
      }

      if (party.contactPoints.length) {
        await tx.contactPoint.createMany({
          data: party.contactPoints.map((cp) => ({
            id: cp.id,
            tenantId: party.tenantId,
            partyId: party.id,
            type: cp.type,
            value: cp.value,
            platform: cp.platform ?? null,
            label: cp.label ?? null,
            isPrimary: cp.isPrimary,
          })),
        });
      }

      if (party.billingAddress) {
        await tx.address.create({
          data: {
            id: party.billingAddress.id,
            tenantId: party.tenantId,
            partyId: party.id,
            type: "BILLING",
            line1: party.billingAddress.line1,
            line2: party.billingAddress.line2,
            city: party.billingAddress.city,
            postalCode: party.billingAddress.postalCode,
            country: party.billingAddress.country,
          },
        });
      }
    };
    if (transaction) {
      await create(getPrismaClient(this.prisma, transaction));
    } else {
      await this.prisma.$transaction(create);
    }
  }

  async updateLifecycle(
    ...[tenantId, party, transition]: Parameters<PartyLifecycleWriter["updateLifecycle"]>
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.updateCustomer(tenantId, party, tx as unknown as TransactionContext);
      await tx.partyLifecycleTransition.create({
        data: { tenantId, partyId: party.id, ...transition },
      });
    });
  }

  async updateCustomer(
    tenantId: string,
    party: PartyAggregate,
    transaction?: TransactionContext,
    expectedUpdatedAt?: Date
  ): Promise<void> {
    if (tenantId !== party.tenantId) {
      throw new Error("Tenant mismatch when updating customer");
    }

    const update = async (tx: PrismaTransactionClient) => {
      await lockPartyWrite(tx, tenantId, party.id, party.persistedUpdatedAt);
      const updated = await tx.party.updateMany({
        where: {
          id: party.id,
          tenantId,
          ...(expectedUpdatedAt
            ? {
                updatedAt: {
                  gte: expectedUpdatedAt,
                  lt: new Date(expectedUpdatedAt.getTime() + 1),
                },
              }
            : {}),
        },
        data: {
          displayName: party.displayName,
          vatId: party.vatId,
          notes: party.notes,
          tags: party.tags,
          lifecycleStatus: party.lifecycleStatus,
          archivedAt: party.archivedAt,
          updatedAt: party.updatedAt,
          kind: party.kind,
          firstName: party.firstName,
          lastName: party.lastName,
          organizationName: party.organizationName,
          jobTitle: party.jobTitle,
          department: party.department,
          industry: party.industry,
          website: party.website,
          birthday: party.birthday,
          size: party.size,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictError("This customer changed. Reload and retry.");
      }

      for (const role of party.roles) {
        await tx.partyRole.upsert({
          where: {
            tenantId_partyId_role: {
              tenantId,
              partyId: party.id,
              role: role as any,
            },
          },
          update: {},
          create: {
            tenantId,
            partyId: party.id,
            role: role as any,
          },
        });
      }

      await tx.contactPoint.deleteMany({ where: { tenantId, partyId: party.id } });
      if (party.contactPoints.length) {
        await tx.contactPoint.createMany({
          data: party.contactPoints.map((contact) => ({
            id: contact.id,
            tenantId,
            partyId: party.id,
            type: contact.type,
            value: contact.value,
            platform: contact.platform ?? null,
            label: contact.label ?? null,
            isPrimary: contact.isPrimary,
          })),
          skipDuplicates: true,
        });
      }

      if (party.billingAddress) {
        await tx.address.upsert({
          where: {
            tenantId_partyId_type_address: {
              tenantId,
              partyId: party.id,
              type: "BILLING",
            },
          },
          update: {
            line1: party.billingAddress.line1,
            line2: party.billingAddress.line2,
            city: party.billingAddress.city,
            postalCode: party.billingAddress.postalCode,
            country: party.billingAddress.country,
          },
          create: {
            id: party.billingAddress.id,
            tenantId,
            partyId: party.id,
            type: "BILLING",
            line1: party.billingAddress.line1,
            line2: party.billingAddress.line2,
            city: party.billingAddress.city,
            postalCode: party.billingAddress.postalCode,
            country: party.billingAddress.country,
          },
        });
      } else {
        await tx.address.deleteMany({
          where: { tenantId, partyId: party.id, type: "BILLING" },
        });
      }
    };
    if (transaction) {
      await update(getPrismaClient(this.prisma, transaction));
    } else {
      await this.prisma.$transaction(update);
    }
  }

  async findCustomerById(
    tenantId: string,
    partyId: string,
    role?: PartyRoleType,
    transaction?: TransactionContext
  ): Promise<PartyAggregate | null> {
    const requestedRole = role ?? "CUSTOMER";
    const row = (await getPrismaClient(this.prisma, transaction).party.findFirst({
      where: { id: partyId, tenantId, roles: { some: { role: requestedRole as any } } },
      include: { contactPoints: true, addresses: true, roles: true },
    })) as any;
    if (!row) {
      return null;
    }
    return toAggregate(row);
  }

  async findPartyById(tenantId: string, partyId: string): Promise<PartyAggregate | null> {
    const row = (await this.prisma.party.findFirst({
      where: { id: partyId, tenantId },
      include: { contactPoints: true, addresses: true, roles: true },
    })) as any;
    return row ? toAggregate(row) : null;
  }

  async findPartyByEmail(tenantId: string, email: string): Promise<PartyAggregate | null> {
    const row = (await this.prisma.party.findFirst({
      where: {
        tenantId,
        contactPoints: { some: { type: "EMAIL", value: email } },
      },
      include: { contactPoints: true, addresses: true, roles: true },
    })) as any;
    return row ? toAggregate(row) : null;
  }

  async ensurePartyRole(tenantId: string, partyId: string, role: PartyRoleType): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockPartyWrite(tx, tenantId, partyId);
      await tx.partyRole.upsert({
        where: {
          tenantId_partyId_role: {
            tenantId,
            partyId,
            role: role as any,
          },
        },
        update: {},
        create: {
          tenantId,
          partyId,
          role: role as any,
        },
      });
    });
  }

  async listCustomers(tenantId: string, filters: ListCustomersFilters, pagination: Pagination) {
    const role = filters.role ?? "CUSTOMER";
    const q = filters.q?.trim();
    const where = {
      tenantId,
      kind: filters.kind,
      roles: { some: { role } },
      archivedAt: filters.includeArchived ? undefined : null,
      ...(q
        ? {
            OR: [
              { displayName: { contains: q, mode: "insensitive" as const } },
              {
                contactPoints: {
                  some: { value: { contains: q, mode: "insensitive" as const } },
                },
              },
              { vatId: { contains: q, mode: "insensitive" as const } },
              { notes: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const pageSize = pagination.pageSize ?? 20;
    const cursor = pagination.cursor;
    if (
      cursor &&
      !(await this.prisma.party.findFirst({
        where: { tenantId, id: cursor },
        select: { id: true },
      }))
    ) {
      return { items: [], nextCursor: null };
    }
    const results = await this.prisma.party.findMany({
      where: cursor ? { ...where, id: { not: cursor } } : where,
      take: pageSize + 1,
      ...(cursor ? { cursor: { id: cursor } } : {}),
      orderBy: [
        filters.sort === "name" ? { displayName: "asc" } : { createdAt: "desc" },
        { id: "asc" },
      ],
      include: { contactPoints: true, addresses: true, roles: true },
    });
    const items = results.slice(0, pageSize).map(toAggregate);
    const nextCursor = results.length > pageSize ? items.at(-1)?.id : null;
    return { items, nextCursor };
  }

  async searchCustomers(
    tenantId: string,
    q: string | undefined,
    role: PartyRoleType | undefined,
    pagination: Pagination
  ) {
    return this.listCustomers(tenantId, { q, role }, pagination);
  }
}
