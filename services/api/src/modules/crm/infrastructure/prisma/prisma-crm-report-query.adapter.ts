import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { CrmReportQuery } from "@corely/contracts";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import type {
  CrmReportData,
  CrmReportQueryPort,
} from "../../application/ports/crm-report-query.port";
type Kind = "created" | "won" | "lost" | "currentOpen";
type AmountRow = {
  currency: string;
  kind: Kind;
  count: bigint;
  value: bigint | null;
  missing: bigint;
};
const empty = () => ({
  count: 0,
  valueCents: 0 as number | null,
  missingAmounts: 0,
  overflow: false,
});
const safe = (value: bigint) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new ValidationError("Report count exceeds the supported range");
  }
  return number;
};
const openFollowUp = Prisma.sql`"type"='TASK' AND "status"='OPEN'`;

@Injectable()
export class PrismaCrmReportQueryAdapter implements CrmReportQueryPort {
  constructor(private readonly prisma: PrismaService) {}
  async hasOpenFollowUp(tenantId: string, dealId: string) {
    const [row] = await this.prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM crm."Activity"
        WHERE "tenantId"=${tenantId} AND "dealId"=${dealId} AND ${openFollowUp}
      )
    `;
    return row.exists;
  }
  async source(
    tenantId: string,
    dealId: string,
    asOf: Date,
    tx?: TransactionContext,
    lock = false
  ) {
    const client = getPrismaClient(this.prisma, tx);
    if (lock) {
      await client.$queryRaw`SELECT "id" FROM crm."Deal" WHERE "tenantId"=${tenantId} AND "id"=${dealId} FOR UPDATE`;
    }
    const deal = await client.deal.findFirst({
      where: { tenantId, id: dealId },
      select: {
        id: true,
        title: true,
        version: true,
        amountCents: true,
        currency: true,
        status: true,
        pipelineId: true,
        stageId: true,
        ownerUserId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!deal) {
      return null;
    }
    const [activity] = await client.$queryRaw<
      Array<{ count: bigint; open: bigint; last: Date | null; revision: string | null }>
    >`
      SELECT COUNT(*) AS count,
        COUNT(*) FILTER (WHERE ${openFollowUp}) AS open,
        MAX(GREATEST("createdAt", COALESCE("activityDate","createdAt"))) FILTER (WHERE COALESCE("activityDate","createdAt") <= ${asOf}) AS last,
        bit_xor(hashtextextended(concat_ws('|',"id","type","status","updatedAt"::text,"dueAt"::text,"activityDate"::text),0))::text AS revision
      FROM crm."Activity" WHERE "tenantId"=${tenantId} AND "dealId"=${dealId}
    `;
    return {
      status: deal.status,
      pipelineId: deal.pipelineId,
      openFollowUps: safe(activity.open),
      source: {
        dealId: deal.id,
        title: deal.title.slice(0, 300),
        version: deal.version,
        currency: deal.currency,
        amountCents: deal.amountCents,
        lastRecordedAt: (activity.last && activity.last > deal.createdAt
          ? activity.last
          : deal.createdAt
        ).toISOString(),
        retrievedAt: asOf.toISOString(),
        path: "/crm/deals/" + encodeURIComponent(deal.id),
        sourceVersion: stableDigest({
          deal,
          activity: {
            count: activity.count.toString(),
            open: activity.open.toString(),
            revision: activity.revision,
          },
        }),
      },
    };
  }
  async report(tenantId: string, query: CrmReportQuery, asOf: Date): Promise<CrmReportData> {
    return this.prisma.$transaction(async (tx) => this.read(tx, tenantId, query, asOf), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }
  private async read(
    client: Prisma.TransactionClient,
    tenantId: string,
    query: CrmReportQuery,
    asOf: Date
  ): Promise<CrmReportData> {
    const owner = query.ownerUserId
      ? Prisma.sql`AND d."ownerUserId"=${query.ownerUserId}`
      : Prisma.empty;
    const from = new Date(query.from),
      to = new Date(query.to);
    const rows = await client.$queryRaw<AmountRow[]>`
      SELECT CASE WHEN d."currency" ~ '^[A-Za-z]{3}$' THEN upper(d."currency") ELSE 'INVALID' END AS currency,
        metric.kind AS kind, COUNT(*) AS count, SUM(d."amountCents") AS value, COUNT(*) FILTER (WHERE d."amountCents" IS NULL) AS missing
      FROM crm."Deal" d
      CROSS JOIN LATERAL (VALUES
        ('created', d."createdAt">=${from} AND d."createdAt"<${to}),
        ('won', d.status='WON' AND d."wonAt">=${from} AND d."wonAt"<${to}),
        ('lost', d.status='LOST' AND d."lostAt">=${from} AND d."lostAt"<${to}),
        ('currentOpen', d.status='OPEN')
      ) AS metric(kind, included)
      WHERE d."tenantId"=${tenantId} AND d."pipelineId"=${query.pipelineId} ${owner} AND metric.included
      GROUP BY 1, 2 ORDER BY 1, 2
    `;
    const currencies = new Map<
      string,
      {
        currency: string;
        created: ReturnType<typeof empty>;
        won: ReturnType<typeof empty>;
        lost: ReturnType<typeof empty>;
        currentOpen: ReturnType<typeof empty>;
      }
    >();
    const totals = {
      created: 0,
      won: 0,
      lost: 0,
      currentOpen: 0,
      overdueTasks: 0,
      winRate: null as number | null,
    };
    for (const row of rows) {
      const bucket = currencies.get(row.currency) || {
        currency: row.currency,
        created: empty(),
        won: empty(),
        lost: empty(),
        currentOpen: empty(),
      };
      const count = safe(row.count),
        value = row.value === null ? 0 : Number(row.value),
        overflow = !Number.isSafeInteger(value);
      bucket[row.kind] = {
        count,
        valueCents: overflow ? null : value,
        missingAmounts: safe(row.missing),
        overflow,
      };
      totals[row.kind] += count;
      currencies.set(row.currency, bucket);
    }
    const filter = {
      tenantId,
      pipelineId: query.pipelineId,
      ...(query.ownerUserId ? { ownerUserId: query.ownerUserId } : {}),
    };
    const stages = await client.deal.groupBy({
      by: ["stageId"],
      where: { ...filter, status: "OPEN" },
      _count: true,
      orderBy: { stageId: "asc" },
    });
    totals.overdueTasks = await client.activity.count({
      where: { tenantId, type: "TASK", status: "OPEN", dueAt: { lt: asOf }, deal: filter },
    });
    totals.winRate = totals.won + totals.lost ? totals.won / (totals.won + totals.lost) : null;
    const inactive = await client.$queryRaw<Array<{ id: string }>>`
      SELECT d."id" FROM crm."Deal" d
      LEFT JOIN LATERAL (
        SELECT MAX(GREATEST(a."createdAt",COALESCE(a."activityDate",a."createdAt"))) FILTER (WHERE COALESCE(a."activityDate",a."createdAt")<=${asOf}) AS last,
          COUNT(*) FILTER (WHERE a."type"='TASK' AND a."status"='OPEN') AS open
        FROM crm."Activity" a WHERE a."tenantId"=${tenantId} AND a."dealId"=d."id"
      ) history ON true
      WHERE d."tenantId"=${tenantId} AND d."pipelineId"=${query.pipelineId} ${owner} AND d.status='OPEN'
        AND GREATEST(d."createdAt",COALESCE(history.last,d."createdAt")) < ${new Date(asOf.getTime() - 10 * 86400000)}
        AND history.open=0
      ORDER BY GREATEST(d."createdAt",COALESCE(history.last,d."createdAt")), d."id" LIMIT 11
    `;
    const inactiveDeals = [];
    for (const row of inactive.slice(0, 10)) {
      const signal = await this.source(
        tenantId,
        row.id,
        asOf,
        client as unknown as TransactionContext
      );
      if (signal) {
        inactiveDeals.push(signal.source);
      }
    }
    return {
      query,
      retrievedAt: asOf.toISOString(),
      totals,
      currencies: [...currencies.values()],
      stages: stages.map((row) => ({
        id: row.stageId,
        name: row.stageId,
        currentOpen: row._count,
      })),
      inactiveDeals,
      hasMoreInactive: inactive.length > 10,
    };
  }
}
