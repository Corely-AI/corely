import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import { Prisma } from "@prisma/client";
import {
  CrmContactFilterSchema,
  CrmEmailPermissionBasisSchema,
  CrmSuppressionReasonSchema,
  type CrmEmailPermissionBasis,
  type CrmSuppressionReason,
} from "@corely/contracts";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import type {
  CrmEmailPermissionRepositoryPort,
  CrmSegmentRepositoryPort,
  CrmSuppressionRepositoryPort,
  CrmWorkspaceScope,
  StoredCrmEmailPermission,
  StoredCrmSegment,
  StoredCrmSuppression,
} from "../../application/ports/crm-audience.port";

const normalizeEmail = (email: string) => email.trim().toLowerCase();

type PermissionRow = Prisma.CrmEmailPermissionGetPayload<object>;
type SuppressionRow = Prisma.CrmEmailSuppressionGetPayload<object>;
type SegmentRow = Prisma.CrmSegmentGetPayload<object>;

const toPermission = (row: PermissionRow): StoredCrmEmailPermission => ({
  partyId: row.partyId,
  basis: CrmEmailPermissionBasisSchema.parse(row.basis),
  source: row.source,
  grantedAt: row.grantedAt,
  reason: row.reason,
  recordedByUserId: row.recordedByUserId,
  updatedAt: row.updatedAt,
});

const toSuppression = (row: SuppressionRow): StoredCrmSuppression => ({
  id: row.id,
  email: row.email,
  reason: CrmSuppressionReasonSchema.parse(row.reason),
  source: row.source,
  note: row.note,
  createdByUserId: row.createdByUserId,
  createdAt: row.createdAt,
});

const toSegment = (row: SegmentRow): StoredCrmSegment => ({
  id: row.id,
  name: row.name,
  description: row.description,
  filter: CrmContactFilterSchema.parse(row.filter),
  createdByUserId: row.createdByUserId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** Callers may pass a wider actor object; only the scope keys reach queries. */
const only = (scope: CrmWorkspaceScope) => ({
  tenantId: scope.tenantId,
  workspaceId: scope.workspaceId,
});

@Injectable()
export class PrismaCrmAudienceRepository
  implements CrmEmailPermissionRepositoryPort, CrmSuppressionRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  // Email permission

  async get(tenantId: string, partyId: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmEmailPermission.findUnique({
      where: { tenantId_partyId: { tenantId, partyId } },
    });
    return row ? toPermission(row) : null;
  }

  async upsert(
    tenantId: string,
    value: Omit<StoredCrmEmailPermission, "updatedAt">,
    tx: TransactionContext
  ) {
    const data = {
      basis: value.basis,
      source: value.source,
      grantedAt: value.grantedAt,
      reason: value.reason,
      recordedByUserId: value.recordedByUserId,
    };
    const row = await getPrismaClient(this.prisma, tx).crmEmailPermission.upsert({
      where: { tenantId_partyId: { tenantId, partyId: value.partyId } },
      create: { tenantId, partyId: value.partyId, ...data },
      update: data,
    });
    return toPermission(row);
  }

  async partyIdsWithBasis(
    tenantId: string,
    bases: readonly CrmEmailPermissionBasis[],
    limit: number
  ) {
    if (!bases.length) {
      return [];
    }
    const rows = await this.prisma.crmEmailPermission.findMany({
      where: { tenantId, basis: { in: [...bases] } },
      select: { partyId: true },
      take: limit + 1,
    });
    if (rows.length > limit) {
      throw new ValidationError(
        `More than ${limit} contacts match this permission filter; add tags or fields to narrow it`
      );
    }
    return rows.map((row) => row.partyId);
  }

  async basesFor(tenantId: string, partyIds: string[]) {
    const result = new Map<string, CrmEmailPermissionBasis>();
    for (let index = 0; index < partyIds.length; index += 1000) {
      const rows = await this.prisma.crmEmailPermission.findMany({
        where: { tenantId, partyId: { in: partyIds.slice(index, index + 1000) } },
        select: { partyId: true, basis: true },
      });
      for (const row of rows) {
        result.set(row.partyId, CrmEmailPermissionBasisSchema.parse(row.basis));
      }
    }
    return result;
  }

  // Suppressions

  async list(
    scope: CrmWorkspaceScope,
    input: { q?: string; reason?: CrmSuppressionReason; cursor?: string; pageSize: number }
  ) {
    const where: Prisma.CrmEmailSuppressionWhereInput = {
      ...only(scope),
      ...(input.q ? { email: { contains: input.q.trim().toLowerCase() } } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    };
    if (
      input.cursor &&
      !(await this.prisma.crmEmailSuppression.findFirst({
        where: { ...where, id: input.cursor },
        select: { id: true },
      }))
    ) {
      throw new ValidationError("Invalid suppression cursor");
    }
    const rows = await this.prisma.crmEmailSuppression.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.pageSize + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, input.pageSize);
    return {
      items: page.map(toSuppression),
      nextCursor: rows.length > input.pageSize ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async findById(scope: CrmWorkspaceScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmEmailSuppression.findFirst({
      where: { ...only(scope), id },
    });
    return row ? toSuppression(row) : null;
  }

  async add(
    scope: CrmWorkspaceScope,
    value: Omit<StoredCrmSuppression, "id" | "createdAt">,
    tx?: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, tx);
    const email = normalizeEmail(value.email);
    const existing = await client.crmEmailSuppression.findUnique({
      where: { tenantId_workspaceId_email: { ...only(scope), email } },
    });
    if (existing) {
      return { suppression: toSuppression(existing), created: false };
    }
    try {
      const row = await client.crmEmailSuppression.create({
        data: { ...only(scope), ...value, email },
      });
      return { suppression: toSuppression(row), created: true };
    } catch (error) {
      // A concurrent writer added the address first; the address is suppressed either way.
      if (!tx && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const row = await client.crmEmailSuppression.findUniqueOrThrow({
          where: { tenantId_workspaceId_email: { ...only(scope), email } },
        });
        return { suppression: toSuppression(row), created: false };
      }
      throw error;
    }
  }

  async remove(scope: CrmWorkspaceScope, id: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).crmEmailSuppression.deleteMany({
      where: { ...only(scope), id },
    });
  }

  async suppressedAmong(scope: CrmWorkspaceScope, emails: string[], tx?: TransactionContext) {
    const wanted = [...new Set(emails.map(normalizeEmail))];
    const result = new Set<string>();
    for (let index = 0; index < wanted.length; index += 1000) {
      const rows = await getPrismaClient(this.prisma, tx).crmEmailSuppression.findMany({
        where: { ...only(scope), email: { in: wanted.slice(index, index + 1000) } },
        select: { email: true },
      });
      rows.forEach((row) => result.add(row.email));
    }
    return result;
  }
}

/**
 * Segments share the adapter class but get their own instance so method names such as list
 * and findById stay unambiguous per port.
 */
@Injectable()
export class PrismaCrmSegmentRepository implements CrmSegmentRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async list(scope: CrmWorkspaceScope, page?: { after?: string }) {
    // Names are unique within the workspace. Assignment pages look ahead one row.
    const rows = await this.prisma.crmSegment.findMany({
      where: { ...only(scope), ...(page?.after ? { name: { gt: page.after } } : {}) },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: page ? 201 : 200,
    });
    return rows.map(toSegment);
  }

  async findById(scope: CrmWorkspaceScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmSegment.findFirst({
      where: { ...only(scope), id },
    });
    return row ? toSegment(row) : null;
  }

  async findByName(scope: CrmWorkspaceScope, name: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).crmSegment.findFirst({
      where: { ...only(scope), name },
    });
    return row ? toSegment(row) : null;
  }

  async create(
    scope: CrmWorkspaceScope,
    value: Omit<StoredCrmSegment, "id" | "createdAt" | "updatedAt">,
    tx: TransactionContext
  ) {
    const row = await getPrismaClient(this.prisma, tx).crmSegment.create({
      data: {
        ...only(scope),
        name: value.name,
        description: value.description,
        filter: value.filter as Prisma.InputJsonValue,
        createdByUserId: value.createdByUserId,
      },
    });
    return toSegment(row);
  }
}
