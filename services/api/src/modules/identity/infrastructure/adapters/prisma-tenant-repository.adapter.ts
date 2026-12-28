import type { TransactionContext } from "@corely/kernel";
import { Injectable, Inject } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService, getPrismaClient } from "@corely/data";
import { Tenant } from "../../domain/entities/tenant.entity";
import {
  type ListTenantsRepoQuery,
  type ListTenantsRepoResult,
  TenantRepositoryPort,
  TenantSlugTakenError,
} from "../../application/ports/tenant-repository.port";
import { isUniqueConstraintErrorOn } from "../../../../shared/infrastructure/database-errors";

/**
 * Prisma Tenant Repository Implementation
 */
@Injectable()
export class PrismaTenantRepository implements TenantRepositoryPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(tenant: Tenant, tx?: TransactionContext): Promise<Tenant> {
    try {
      const data = await getPrismaClient(this.prisma, tx).tenant.create({
        data: {
          id: tenant.getId(),
          name: tenant.getName(),
          slug: tenant.getSlug(),
          status: tenant.getStatus(),
          createdAt: tenant.getCreatedAt(),
        },
      });

      return Tenant.restore(data);
    } catch (error) {
      if (isUniqueConstraintErrorOn(error, "slug")) {
        throw new TenantSlugTakenError();
      }
      throw error;
    }
  }

  async findById(id: string): Promise<Tenant | null> {
    const data = await this.prisma.tenant.findUnique({
      where: { id },
    });

    if (!data) {
      return null;
    }
    return Tenant.restore(data);
  }

  async findBySlug(slug: string, tx?: TransactionContext): Promise<Tenant | null> {
    const data = await getPrismaClient(this.prisma, tx).tenant.findUnique({
      where: { slug },
    });

    if (!data) {
      return null;
    }
    return Tenant.restore(data);
  }

  async listAll(query: ListTenantsRepoQuery): Promise<ListTenantsRepoResult> {
    const where: Prisma.TenantWhereInput = {};

    if (query.q) {
      const signupMatches = await this.findSignupEmails(Prisma.sql`
        strpos(lower(account.email), lower(${query.q})) > 0
      `);
      const matchedTenantIds = [
        ...new Set([
          ...signupMatches.map(({ tenantId }) => tenantId),
          ...(query.workspaceMatchTenantIds ?? []),
        ]),
      ];
      where.OR = [
        { name: { contains: query.q, mode: "insensitive" } },
        { slug: { contains: query.q, mode: "insensitive" } },
        { id: { in: matchedTenantIds } },
      ];
    }

    if (query.status) {
      where.status = query.status;
    }

    const [sortFieldRaw, sortDirectionRaw] = (query.sort ?? "createdAt:desc").split(":");
    const sortDirection: Prisma.SortOrder =
      sortDirectionRaw?.toLowerCase() === "asc" ? "asc" : "desc";
    const sortField = ["name", "slug", "status", "createdAt"].includes(sortFieldRaw)
      ? sortFieldRaw
      : "createdAt";
    const orderBy: Prisma.TenantOrderByWithRelationInput = { [sortField]: sortDirection };

    const skip = (query.page - 1) * query.pageSize;
    const take = query.pageSize;

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.tenant.findMany({
        where,
        orderBy: [orderBy, { id: "asc" }],
        skip,
        take,
      }),
      this.prisma.tenant.count({ where }),
    ]);

    const signupRows = rows.length
      ? await this.findSignupEmails(
          Prisma.sql`origin."tenantId" IN (${Prisma.join(rows.map(({ id }) => id))})`
        )
      : [];

    return {
      items: rows.map((row) => Tenant.restore(row)),
      signupEmails: new Map(signupRows.map(({ tenantId, email }) => [tenantId, email])),
      total,
    };
  }

  private findSignupEmails(filter: Prisma.Sql) {
    // The signup transaction records the originating account. Conflicting audit actors
    // or a missing original account leave the email unverified.
    return this.prisma.$queryRaw<Array<{ tenantId: string; email: string }>>(Prisma.sql`
      SELECT origin."tenantId", account.email
      FROM (
        SELECT "tenantId", min("actorUserId") AS "userId"
        FROM "workflow"."AuditLog"
        WHERE action = 'identity.sign_up'
          AND entity = 'User'
          AND "actorUserId" = "entityId"
          AND "tenantId" IS NOT NULL
        GROUP BY "tenantId"
        HAVING count(DISTINCT "actorUserId") = 1
      ) AS origin
      JOIN "identity"."User" AS account ON account.id = origin."userId"
      WHERE ${filter}
    `);
  }

  async slugExists(slug: string): Promise<boolean> {
    const count = await this.prisma.tenant.count({
      where: { slug },
    });

    return count > 0;
  }

  async update(tenant: Tenant): Promise<Tenant> {
    const data = await this.prisma.tenant.update({
      where: { id: tenant.getId() },
      data: {
        name: tenant.getName(),
        slug: tenant.getSlug(),
        status: tenant.getStatus(),
        plan: tenant.getPlan(),
        planStatus: tenant.getPlanStatus(),
        billingMethod: tenant.getBillingMethod(),
        billingNote: tenant.getBillingNote(),
        planUpdatedAt: tenant.getPlanUpdatedAt(),
        planUpdatedBy: tenant.getPlanUpdatedBy(),
      },
    });

    return Tenant.restore(data);
  }
}
