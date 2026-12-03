import { createHash } from "node:crypto";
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
  DealBoardPlacement,
  DealRepoPort,
  DealStageTransition,
  ListDealsFilters,
  RelocationDeal,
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
  stageId: deal.stageId,
  lastTransitionCommand: deal.lastTransitionCommand,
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
      select: { id: true, stageId: true, pipelineId: true, version: true },
    });
    return rows;
  }

  async relocateOpenDeals(
    tenantId: string,
    deals: readonly RelocationDeal[],
    destination: string,
    now: Date,
    userId: string | undefined,
    correlationId: string | undefined,
    tx: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, tx);
    const last = await client.deal.findFirst({
      where: { tenantId, pipelineId: deals[0].pipelineId, stageId: destination },
      orderBy: { boardPosition: "desc" },
      select: { boardPosition: true },
    });
    const destinationPosition = Math.min((last?.boardPosition ?? -1) + 1, 2147483647);
    const updated = await client.deal.updateMany({
      where: { tenantId, status: "OPEN", OR: deals.map(({ id, version }) => ({ id, version })) },
      data: {
        stageId: destination,
        boardPosition: destinationPosition,
        updatedAt: now,
        version: { increment: 1 },
        lastTransitionCommand: null,
      },
    });
    if (updated.count !== deals.length) {
      throw new ConflictError("The deals changed. Reload and retry.");
    }

    await client.dealStageTransition.createMany({
      data: deals.map((deal) => ({
        tenantId,
        dealId: deal.id,
        fromStageId: deal.stageId,
        toStageId: destination,
        transitionedAt: now,
        transitionedByUserId: userId ?? null,
      })),
    });
    const eventType = "crm.deal.stage.changed";
    const events = deals.map((deal) => ({
      dealId: deal.id,
      payloadJson: JSON.stringify({
        dealId: deal.id,
        pipelineId: deal.pipelineId,
        fromStageId: deal.stageId,
        stageId: destination,
        status: "OPEN",
        version: deal.version + 1,
      }),
    }));
    await client.auditLog.createMany({
      data: events.map(({ dealId, payloadJson }) => ({
        tenantId,
        actorUserId: userId ?? "system",
        action: eventType,
        entity: "deal",
        entityId: dealId,
        details: payloadJson,
      })),
    });
    // The enclosing pipeline update enqueues the pipeline event and schedules dispatch.
    await client.outboxEvent.createMany({
      data: events.map(({ payloadJson }) => ({
        tenantId,
        eventType,
        correlationId,
        payloadJson,
      })),
    });
  }

  async findById(tenantId: string, dealId: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).deal.findFirst({
      where: { id: dealId, tenantId },
    });
    return row ? toAggregate(row) : null;
  }

  async list(tenantId: string, filters: ListDealsFilters, pageSize = 20, cursor?: string) {
    const search = filters.q?.replace(/[\\%_]/g, "\\$&");
    const where: Prisma.DealWhereInput = {
      tenantId,
      ...(filters.partyId ? { partyId: filters.partyId } : {}),
      ...(filters.pipelineId ? { pipelineId: filters.pipelineId } : {}),
      ...(filters.stageId ? { stageId: filters.stageId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.ownerUserId ? { ownerUserId: filters.ownerUserId } : {}),
      ...(search ? { title: { contains: search, mode: "insensitive" } } : {}),
    };
    const sortBy = filters.boardOrder ? "boardPosition" : (filters.sortBy ?? "createdAt");
    const direction = filters.boardOrder ? "asc" : (filters.sortDirection ?? "desc");
    const orderBy: Prisma.DealOrderByWithRelationInput[] = [{ [sortBy]: direction }, { id: "asc" }];
    const encodeCursor = (row: Deal) => {
      if (filters.boardOrder) {
        return row.id;
      }
      // Keep tokens bounded even when the sort key is a long title.
      const boundary = createHash("sha256")
        .update(JSON.stringify([sortBy, direction, row[sortBy]]))
        .digest("base64url");
      return Buffer.from(JSON.stringify([row.id, boundary])).toString("base64url");
    };

    let rows: Deal[];
    if (cursor) {
      let id: unknown = cursor;
      if (!filters.boardOrder) {
        try {
          if (cursor.length > 512) {
            throw new Error("Cursor is too long");
          }
          const decoded: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
          id = Array.isArray(decoded) ? decoded[0] : undefined;
        } catch {
          throw new ValidationError("Invalid deal cursor. Restart from the first page.");
        }
      }
      if (typeof id !== "string" || !id) {
        throw new ValidationError("Invalid deal cursor. Restart from the first page.");
      }
      const cursorId = id;
      rows = await this.prisma.$transaction(
        async (tx) => {
          const boundary = await tx.deal.findFirst({ where: { ...where, id: cursorId } });
          if (!boundary || encodeCursor(boundary) !== cursor) {
            throw new ValidationError("Stale deal cursor. Restart from the first page.");
          }

          // Prisma reads the cursor row again to order the page, including NULL handling.
          // Use the same snapshot so that it cannot see a different boundary.
          return tx.deal.findMany({
            where,
            orderBy,
            take: pageSize + 1,
            cursor: { id: cursorId },
            skip: 1,
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
      );
    } else {
      rows = await this.prisma.deal.findMany({ where, orderBy, take: pageSize + 1 });
    }

    const page = rows.slice(0, pageSize);
    const last = page.at(-1);
    return {
      items: page.map(toAggregate),
      nextCursor: rows.length > pageSize && last ? encodeCursor(last) : null,
    };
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
    { beforeDealId, afterDealId }: DealBoardPlacement,
    tx: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, tx);
    const stage = { tenantId, pipelineId, stageId };
    const positionStep = 1024;
    const minPosition = -2147483648;
    const maxPosition = 2147483647;
    const current = await client.deal.findFirst({
      where: { ...stage, id: dealId },
      select: { boardPosition: true },
    });
    if (!current) {
      throw new NotFoundError("Deal not found in the selected stage");
    }

    const anchorId = afterDealId ?? beforeDealId;
    const anchor =
      anchorId === null
        ? null
        : await client.deal.findFirst({
            where: { ...stage, id: anchorId },
            select: { id: true, boardPosition: true },
          });
    if ((anchorId !== null && !anchor) || anchor?.id === dealId) {
      throw new ValidationError("Choose a destination deal in the selected stage");
    }

    const descending = !anchor || !afterDealId;
    const comparison = descending ? "lt" : "gt";
    const direction = descending ? "desc" : "asc";
    const neighbor = await client.deal.findFirst({
      where: {
        ...stage,
        id: { not: dealId },
        ...(anchor
          ? {
              OR: [
                { boardPosition: { [comparison]: anchor.boardPosition } },
                { boardPosition: anchor.boardPosition, id: { [comparison]: anchor.id } },
              ],
            }
          : {}),
      },
      select: { boardPosition: true },
      orderBy: [{ boardPosition: direction }, { id: direction }],
    });
    const previousPosition = (descending ? neighbor : anchor)?.boardPosition;
    const nextPosition = (descending ? anchor : neighbor)?.boardPosition;

    let position: number | undefined;
    if (previousPosition === undefined) {
      position = nextPosition === undefined ? 0 : nextPosition - positionStep;
    } else if (nextPosition === undefined) {
      position = previousPosition + positionStep;
    } else if (nextPosition - previousPosition > 1) {
      position = Math.floor((previousPosition + nextPosition) / 2);
    }

    if (position !== undefined && position >= minPosition && position <= maxPosition) {
      if (current.boardPosition !== position) {
        await client.$executeRaw`
          UPDATE crm."Deal" SET "boardPosition" = ${position}
          WHERE id = ${dealId} AND "tenantId" = ${tenantId}
            AND "pipelineId" = ${pipelineId} AND "stageId" = ${stageId}
        `;
      }
      return;
    }

    // Existing dense or tied positions occasionally need rebalancing. Leave gaps so subsequent
    // moves can use the indexed neighbors and update just the moved deal.
    const rows = await client.deal.findMany({
      where: { ...stage, id: { not: dealId } },
      select: { id: true },
      orderBy: [{ boardPosition: "asc" }, { id: "asc" }],
    });
    const ids = rows.map(({ id }) => id);
    const index = anchorId === null ? ids.length : ids.indexOf(anchorId);
    ids.splice(index + (afterDealId ? 1 : 0), 0, dealId);
    const spacing = Math.max(1, Math.min(positionStep, Math.floor(maxPosition / ids.length)));
    await client.$executeRaw`
      UPDATE crm."Deal" AS deal SET "boardPosition" = (positions.ordinality - 1) * ${spacing}
      FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) WITH ORDINALITY AS positions(id, ordinality)
      WHERE deal.id = positions.id AND deal."tenantId" = ${tenantId}
        AND deal."pipelineId" = ${pipelineId} AND deal."stageId" = ${stageId}
        AND deal."boardPosition" IS DISTINCT FROM (positions.ordinality - 1) * ${spacing}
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
