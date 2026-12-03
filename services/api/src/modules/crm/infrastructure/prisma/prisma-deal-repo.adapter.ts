import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import { Prisma, type Deal } from "@prisma/client";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  parseLocalDate,
  type TransactionContext,
} from "@corely/kernel";
import {
  DealPipelineSchema,
  PipelineConfigSchema,
  PipelineStageSchema,
  type DealPipeline,
} from "@corely/contracts";
import { DealAggregate } from "../../domain/deal.aggregate";
import type {
  DealRepoPort,
  DealStageTransition,
  ListDealsFilters,
} from "../../application/ports/deal-repository.port";

const legacyPipelineSchema = PipelineConfigSchema.extend({
  stages: PipelineStageSchema.pick({
    id: true,
    name: true,
    orderIndex: true,
    isClosedStage: true,
  }).array(),
});

const toAggregate = (row: Deal): DealAggregate =>
  new DealAggregate({
    ...row,
    expectedCloseDate: row.expectedCloseDate
      ? parseLocalDate(row.expectedCloseDate.toISOString().split("T")[0])
      : null,
    tags: row.tags ?? [],
  });

const dealFields = (deal: DealAggregate) => ({
  title: deal.title,
  partyId: deal.partyId,
  companyId: deal.companyId ?? null,
  stageId: deal.stageId,
  amountCents: deal.amountCents,
  currency: deal.currency,
  expectedCloseDate: deal.expectedCloseDate ? new Date(deal.expectedCloseDate) : null,
  probability: deal.probability,
  status: deal.status,
  ownerUserId: deal.ownerUserId,
  notes: deal.notes,
  tags: deal.tags,
  wonAt: deal.wonAt,
  lostAt: deal.lostAt,
  lostReason: deal.lostReason,
  updatedAt: deal.updatedAt,
});

@Injectable()
export class PrismaDealRepoAdapter implements DealRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async findPipeline(tenantId: string, tx?: TransactionContext) {
    const record = await getPrismaClient(this.prisma, tx).pipelineConfig.findUnique({
      where: { tenantId },
      select: { stagesJson: true },
    });
    if (!record) {
      return null;
    }
    const stored: unknown = JSON.parse(record.stagesJson);
    return legacyPipelineSchema.parse(Array.isArray(stored) ? { stages: stored } : stored);
  }

  async listPipelines(tenantId: string) {
    const rows = await this.prisma.dealPipeline.findMany({
      where: { tenantId },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return rows.map((row) => DealPipelineSchema.parse(row));
  }

  async findNamedPipeline(tenantId: string, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).dealPipeline.findUnique({
      where: { tenantId_id: { tenantId, id } },
    });
    return row ? DealPipelineSchema.parse(row) : null;
  }

  async putPipeline(tenantId: string, pipeline: DealPipeline, tx: TransactionContext) {
    const { id, name, stages, ...details } = pipeline;
    if (name === undefined || stages === undefined) {
      throw new Error("Pipeline persistence requires a name and stages.");
    }
    const data = { name, stages, ...details };
    await getPrismaClient(this.prisma, tx).dealPipeline.upsert({
      where: { tenantId_id: { tenantId, id } },
      create: { tenantId, id, ...data },
      update: data,
    });
  }

  async lockPipeline(tenantId: string, pipelineId: string, tx: TransactionContext) {
    const key = JSON.stringify(["crm.dealPipeline", tenantId, pipelineId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  async findOpenPipelineDeals(
    tenantId: string,
    pipelineId: string,
    stages: readonly string[] | null,
    limit: number | undefined,
    tx: TransactionContext
  ) {
    const rows = await getPrismaClient(this.prisma, tx).deal.findMany({
      where: {
        tenantId,
        pipelineId,
        status: "OPEN",
        ...(stages ? { stageId: { in: [...stages] } } : {}),
      },
      orderBy: { id: "asc" },
      take: limit,
    });
    return rows.map(toAggregate);
  }

  async findById(tenantId: string, dealId: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).deal.findFirst({
      where: { id: dealId, tenantId },
    });
    return row ? toAggregate(row) : null;
  }

  async list(tenantId: string, filters: ListDealsFilters, pageSize = 20, cursor?: string) {
    const where: Prisma.DealWhereInput = {
      tenantId,
      ...(filters.partyIds
        ? { partyId: { in: filters.partyIds } }
        : filters.partyId
          ? { partyId: filters.partyId }
          : {}),
      ...(filters.pipelineId ? { pipelineId: filters.pipelineId } : {}),
      ...(filters.stageId ? { stageId: filters.stageId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.ownerUserId ? { ownerUserId: filters.ownerUserId } : {}),
      ...(filters.q ? { title: { contains: filters.q, mode: "insensitive" } } : {}),
    };
    if (
      cursor &&
      !(await this.prisma.deal.findFirst({
        where: { ...where, id: cursor },
        select: { id: true },
      }))
    ) {
      throw new ValidationError("Invalid deal cursor");
    }
    const sort: Prisma.DealOrderByWithRelationInput = filters.sortBy
      ? { [filters.sortBy]: filters.sortDirection ?? "desc" }
      : { createdAt: "desc" };
    const rows = await this.prisma.deal.findMany({
      where,
      take: pageSize + 1,
      skip: cursor ? 1 : 0,
      ...(cursor ? { cursor: { id: cursor } } : {}),
      orderBy: filters.boardOrder
        ? [{ boardPosition: "asc" }, { id: "asc" }]
        : [sort, { id: "asc" }],
    });

    const items = rows.slice(0, pageSize).map(toAggregate);
    return { items, nextCursor: rows.length > pageSize ? (items.at(-1)?.id ?? null) : null };
  }

  async boardTotals(tenantId: string, pipelineId: string) {
    const rows = await this.prisma.$queryRaw<
      {
        stageId: string;
        currency: string;
        count: bigint;
        amount: string;
        weighted: string;
      }[]
    >`
      SELECT "stageId", currency, count(*) AS count,
        coalesce(sum("amountCents"), 0)::text AS amount,
        coalesce(sum("amountCents"::numeric * coalesce(probability, 0) / 100), 0)::text AS weighted
      FROM crm."Deal" WHERE "tenantId" = ${tenantId} AND "pipelineId" = ${pipelineId}
      GROUP BY "stageId", currency ORDER BY "stageId", currency
    `;
    const grouped = new Map<
      string,
      {
        stageId: string;
        count: number;
        currencies: {
          currency: string;
          amountCents: number;
          weightedAmountCents: number;
        }[];
      }
    >();
    for (const row of rows) {
      const stage = grouped.get(row.stageId) ?? { stageId: row.stageId, count: 0, currencies: [] };
      stage.count += Number(row.count);
      stage.currencies.push({
        currency: row.currency,
        amountCents: Number(row.amount),
        weightedAmountCents: Number(row.weighted),
      });
      grouped.set(row.stageId, stage);
    }
    return { stages: [...grouped.values()] };
  }

  async reorder(
    tenantId: string,
    dealId: string,
    pipelineId: string,
    stageId: string,
    beforeDealId: string | null,
    tx: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, tx);
    const rows = await client.deal.findMany({
      where: { tenantId, pipelineId, stageId },
      select: { id: true },
      orderBy: [{ boardPosition: "asc" }, { id: "asc" }],
    });
    const ids = rows.map(({ id }) => id).filter((id) => id !== dealId);
    if (!rows.some(({ id }) => id === dealId)) {
      throw new NotFoundError("Deal not found in the selected stage");
    }
    const index = beforeDealId === null ? ids.length : ids.indexOf(beforeDealId);
    if (index < 0) {
      throw new ValidationError("Choose a destination deal in the selected stage");
    }
    ids.splice(index, 0, dealId);
    await client.$executeRaw`
      UPDATE crm."Deal" AS deal SET "boardPosition" = positions.ordinality - 1
      FROM unnest(ARRAY[${Prisma.join(ids)}]::text[]) WITH ORDINALITY AS positions(id, ordinality)
      WHERE deal.id = positions.id AND deal."tenantId" = ${tenantId}
        AND deal."pipelineId" = ${pipelineId} AND deal."stageId" = ${stageId}
    `;
  }

  async create(tenantId: string, deal: DealAggregate, tx?: TransactionContext) {
    if (tenantId !== deal.tenantId) {
      throw new Error("Tenant mismatch when creating deal");
    }
    await getPrismaClient(this.prisma, tx).deal.create({
      data: {
        ...dealFields(deal),
        id: deal.id,
        tenantId,
        pipelineId: deal.pipelineId,
        createdAt: deal.createdAt,
      },
    });
  }

  async update(tenantId: string, deal: DealAggregate, tx?: TransactionContext) {
    if (tenantId !== deal.tenantId) {
      throw new Error("Tenant mismatch when updating deal");
    }
    const updated = await getPrismaClient(this.prisma, tx).deal.updateMany({
      where: { id: deal.id, tenantId, version: deal.version },
      data: { ...dealFields(deal), version: { increment: 1 } },
    });
    if (updated.count !== 1) {
      throw new ConflictError("The deal changed. Reload and retry.");
    }
    deal.version += 1;
  }

  async recordStageTransition(
    transition: DealStageTransition,
    tx?: TransactionContext
  ): Promise<void> {
    await getPrismaClient(this.prisma, tx).dealStageTransition.create({ data: transition });
  }

  async getStageTransitions(
    tenantId: string,
    dealId: string,
    limit = 100
  ): Promise<DealStageTransition[]> {
    return this.prisma.dealStageTransition.findMany({
      where: { tenantId, dealId },
      orderBy: { transitionedAt: "desc" },
      take: limit,
      select: {
        tenantId: true,
        dealId: true,
        fromStageId: true,
        toStageId: true,
        transitionedByUserId: true,
        transitionedAt: true,
      },
    });
  }
}
