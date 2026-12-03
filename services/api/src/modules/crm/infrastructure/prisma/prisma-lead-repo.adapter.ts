import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { LeadAggregate, LeadStatus, LeadSource } from "../../domain/lead.aggregate";
import { LeadRepoPort, ListLeadsFilters } from "../../application/ports/lead-repository.port";

@Injectable()
export class PrismaLeadRepoAdapter implements LeadRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, lead: LeadAggregate, tx?: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx).lead.create({
      data: {
        id: lead.id,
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
    await getPrismaClient(this.prisma, tx).lead.update({
      where: { id: lead.id, tenantId },
      data: {
        status: lead.status,
        ownerUserId: lead.ownerUserId,
        lastRepliedAt: lead.lastRepliedAt,
        updatedAt: lead.updatedAt,
        convertedDealId: lead.convertedDealId,
        convertedPartyId: lead.convertedPartyId,
        convertedCompanyId: lead.convertedCompanyId ?? null,
      },
    });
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
    const row = await (this.prisma as any).lead.findFirst({
      where: { tenantId, convertedDealId: dealId },
      orderBy: { updatedAt: "desc" },
    });
    return row ? this.toAggregate(row) : null;
  }

  async findLatestByEmail(tenantId: string, email: string): Promise<LeadAggregate | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const row = await (this.prisma as any).lead.findFirst({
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
      where: { id, tenantId },
      data: {
        lastRepliedAt: repliedAt,
        updatedAt: repliedAt,
      },
    });
  }

  async list(tenantId: string, filters?: ListLeadsFilters): Promise<LeadAggregate[]> {
    const where: any = { tenantId };
    if (filters?.status) {
      where.status = filters.status;
    }
    const rows = await (this.prisma as any).lead.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r: any) => this.toAggregate(r));
  }

  private toAggregate(row: any): LeadAggregate {
    return new LeadAggregate({
      id: row.id,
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
