import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import { ConflictError, ValidationError, type TransactionContext } from "@corely/kernel";
import { CLOSED_LEAD_STATUSES, LeadStatusSchema, type LeadFieldPatch } from "@corely/contracts";
import type { Lead, Prisma } from "@prisma/client";
import { LeadAggregate, LeadStatus, LeadSource } from "../../domain/lead.aggregate";
import { LeadRepoPort, ListLeadsFilters } from "../../application/ports/lead-repository.port";

@Injectable()
export class PrismaLeadRepoAdapter implements LeadRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, lead: LeadAggregate, tx?: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx).lead.create({
      data: {
        id: lead.id,
        title: lead.title,
        personId: lead.personId,
        companyId: lead.companyId,
        tenantId,
        source: lead.source,
        status: lead.status,
        firstName: lead.firstName,
        lastName: lead.lastName,
        companyName: lead.companyName,
        email: lead.email,
        phone: lead.phone,
        ownerUserId: lead.ownerUserId,
        notes: lead.notes,
        lastRepliedAt: lead.lastRepliedAt,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        convertedDealId: lead.convertedDealId,
        convertedPartyId: lead.convertedPartyId,
        convertedCompanyId: lead.convertedCompanyId ?? null,
      },
    });
  }

  async update(tenantId: string, lead: LeadAggregate, tx?: TransactionContext): Promise<void> {
    const result = await getPrismaClient(this.prisma, tx).lead.updateMany({
      where: {
        id: lead.id,
        tenantId,
        linkVersion: lead.linkVersion ?? 0,
        status: lead.status === "CONVERTED" ? { not: "CONVERTED" } : lead.status,
      },
      data: {
        title: lead.title,
        personId: lead.personId,
        companyId: lead.companyId,
        linkVersion: { increment: 1 },
        status: lead.status,
        updatedAt: lead.updatedAt,
        convertedDealId: lead.convertedDealId,
        convertedPartyId: lead.convertedPartyId,
        convertedCompanyId: lead.convertedCompanyId ?? null,
      },
    });
    if (!result.count) {
      throw new ConflictError("Lead changed. Reload before saving.");
    }
  }

  async updateFields(
    tenantId: string,
    lead: LeadAggregate,
    fields: LeadFieldPatch,
    tx: TransactionContext
  ): Promise<void> {
    const { count } = await getPrismaClient(this.prisma, tx).lead.updateMany({
      where: {
        tenantId,
        id: lead.id,
        status: lead.status,
        linkVersion: lead.linkVersion ?? 0,
      },
      data: { ...fields, linkVersion: { increment: 1 } },
    });
    if (count !== 1) {
      throw new ConflictError("Lead changed. Reload before editing.");
    }
  }

  async changeStatus(
    tenantId: string,
    id: string,
    expected: LeadStatus,
    status: LeadStatus,
    at: Date,
    tx: TransactionContext,
    reason: "manual" | "outreach_accepted" | "human_reply"
  ) {
    const { count } = await getPrismaClient(this.prisma, tx).lead.updateMany({
      where: {
        tenantId,
        id,
        status: expected,
        ...(reason === "outreach_accepted" ? { firstOutreachAt: null } : {}),
      },
      data: {
        status,
        ...(reason === "outreach_accepted" ? { firstOutreachAt: at } : {}),
        updatedAt: at,
      },
    });
    return count === 1;
  }

  async history(tenantId: string, ids: string[]) {
    const id = { in: ids };
    const [leads, deals] = await Promise.all([
      this.prisma.lead.findMany({
        where: {
          tenantId,
          OR: [
            { personId: id },
            { companyId: id },
            { convertedPartyId: id },
            { convertedCompanyId: id },
          ],
        },
        select: {
          id: true,
          title: true,
          firstName: true,
          lastName: true,
          companyName: true,
          status: true,
          createdAt: true,
          convertedDealId: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.deal.findMany({
        where: { tenantId, OR: [{ partyId: id }, { companyId: id }] },
        select: {
          id: true,
          title: true,
          status: true,
          createdAt: true,
          amountCents: true,
          currency: true,
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    return {
      leads: leads.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
      deals: deals.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
    };
  }
  async findById(
    tenantId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<LeadAggregate | null> {
    const row = await getPrismaClient(this.prisma, tx).lead.findFirst({
      where: { id, tenantId },
    });
    if (!row) {
      return null;
    }
    return this.toAggregate(row);
  }

  async findByConvertedDealId(tenantId: string, dealId: string): Promise<LeadAggregate | null> {
    const row = await this.prisma.lead.findFirst({
      where: { tenantId, convertedDealId: dealId },
      orderBy: { updatedAt: "desc" },
    });
    return row ? this.toAggregate(row) : null;
  }

  async findLatestByEmail(tenantId: string, email: string): Promise<LeadAggregate | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const row = await this.prisma.lead.findFirst({
      where: {
        tenantId,
        email: {
          equals: normalizedEmail,
          mode: "insensitive",
        },
      },
      orderBy: { updatedAt: "desc" },
    });
    return row ? this.toAggregate(row) : null;
  }

  async touchLastRepliedAt(
    tenantId: string,
    id: string,
    repliedAt: Date,
    tx?: TransactionContext
  ): Promise<void> {
    await getPrismaClient(this.prisma, tx).lead.updateMany({
      where: { id, tenantId, OR: [{ lastRepliedAt: null }, { lastRepliedAt: { lt: repliedAt } }] },
      data: {
        lastRepliedAt: repliedAt,
      },
    });
  }

  async list(tenantId: string, filters?: ListLeadsFilters): Promise<LeadAggregate[]> {
    const rows = await this.prisma.lead.findMany({
      where: this.filters(tenantId, filters),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return rows.map((row) => this.toAggregate(row));
  }

  private filters(tenantId: string, filters?: ListLeadsFilters): Prisma.LeadWhereInput {
    return {
      tenantId,
      ...(filters?.status ? { status: LeadStatusSchema.parse(filters.status) } : {}),
      ...(filters?.includeClosed === false
        ? { NOT: { status: { in: [...CLOSED_LEAD_STATUSES] } } }
        : {}),
    };
  }

  async listPage(
    tenantId: string,
    filters: Pick<ListLeadsFilters, "status" | "includeClosed">,
    pageSize: number,
    cursor?: string
  ) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new ValidationError("Use a page size between 1 and 100");
    }
    const where = this.filters(tenantId, filters);
    if (cursor) {
      if (cursor.length > 200) {
        throw new ValidationError("Invalid Lead cursor");
      }
      const boundary = await this.prisma.lead.findFirst({ where: { ...where, id: cursor } });
      if (!boundary) {
        throw new ValidationError("Stale Lead cursor; restart the query");
      }
      where.AND = [
        {
          OR: [
            { createdAt: { lt: boundary.createdAt } },
            { createdAt: boundary.createdAt, id: { lt: boundary.id } },
          ],
        },
      ];
    }
    const rows = await this.prisma.lead.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pageSize + 1,
    });
    const page = rows.slice(0, pageSize);
    return {
      items: page.map((row) => this.toAggregate(row)),
      nextCursor: rows.length > pageSize ? (page.at(-1)?.id ?? null) : null,
    };
  }

  private toAggregate(row: Lead): LeadAggregate {
    return new LeadAggregate({
      id: row.id,
      title: row.title,
      personId: row.personId,
      companyId: row.companyId,
      linkVersion: row.linkVersion,
      tenantId: row.tenantId,
      source: row.source as LeadSource,
      status: row.status as LeadStatus,
      firstName: row.firstName,
      lastName: row.lastName,
      companyName: row.companyName,
      email: row.email,
      phone: row.phone,
      ownerUserId: row.ownerUserId,
      convertedDealId: row.convertedDealId,
      convertedPartyId: row.convertedPartyId,
      convertedCompanyId: row.convertedCompanyId ?? null,
      lastRepliedAt: row.lastRepliedAt,
      notes: row.notes,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }
}
