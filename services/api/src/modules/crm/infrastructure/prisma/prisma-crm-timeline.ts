import { Prisma, type Activity } from "@prisma/client";
import { z } from "zod";
import { CrmTimelineFilterSchema, type CrmTimelineFilter } from "@corely/contracts";
import { ValidationError } from "@corely/kernel";
import type { PrismaService } from "@corely/data";
import type { TimelineItem } from "../../application/ports/activity-repository.port";

type EntityType = "party" | "deal" | "lead";
type Reference = { id: string; kind: "ACTIVITY" | "STAGE_TRANSITION"; timestamp: Date };
const cursorSchema = z.tuple([
  z.enum(["party", "deal", "lead"]),
  z.string().min(1),
  z.string().datetime(),
  z.enum(["ACTIVITY", "STAGE_TRANSITION"]),
  z.string().min(1),
  CrmTimelineFilterSchema,
]);
export async function readCrmTimeline(
  prisma: PrismaService,
  tenantId: string,
  entityType: EntityType,
  entityId: string,
  pageSize: number,
  cursor: string | undefined,
  includeRelatedDeals: boolean,
  includePartyRecords: boolean,
  filter: CrmTimelineFilter,
  partyIds: string[],
  workspaceId: string | undefined,
  mapActivity: (row: Activity) => TimelineItem
) {
  const sources = Prisma.sql`
    WITH timeline AS (
      SELECT a.id, 'ACTIVITY'::text AS kind,
        coalesce(a."activityDate", a."createdAt") AS timestamp
      FROM crm."Activity" a WHERE a."tenantId" = ${tenantId}
      AND (a."outreachWorkspaceId" IS NULL OR a."outreachWorkspaceId" = ${workspaceId ?? ""})
      AND (${filter} = 'ALL' OR a.type::text = ${filter} OR (${filter} = 'COMMUNICATION' AND a.type::text = 'EMAIL_DRAFT'))
      AND (${includeRelatedDeals} OR (a."dealId" IS NULL AND a."leadId" IS NULL))
      AND (${includePartyRecords} OR a."partyId" IS NULL)
      AND (
        (${entityType} = 'lead' AND a."leadId" = ${entityId}) OR
        (${entityType} = 'deal' AND a."dealId" = ${entityId}) OR
        (${entityType} = 'party' AND (a."partyId" IN (${Prisma.join(partyIds.length ? partyIds : [entityId])}) OR (
          ${includeRelatedDeals} AND EXISTS (
            SELECT 1 FROM crm."Deal" d WHERE d.id = a."dealId"
              AND d."tenantId" = ${tenantId} AND d."partyId" IN (${Prisma.join(partyIds.length ? partyIds : [entityId])})
          )
        )))
      )
      UNION ALL
      SELECT t.id, 'STAGE_TRANSITION'::text, t."transitionedAt"
      FROM crm."DealStageTransition" t WHERE t."tenantId" = ${tenantId}
      AND (${filter} = 'ALL' OR ${filter} = 'STAGE') AND (
        (${entityType} = 'deal' AND t."dealId" = ${entityId}) OR
        (${entityType} = 'party' AND ${includeRelatedDeals} AND EXISTS (
          SELECT 1 FROM crm."Deal" d WHERE d.id = t."dealId"
            AND d."tenantId" = ${tenantId} AND d."partyId" IN (${Prisma.join(partyIds.length ? partyIds : [entityId])})
        ))
      )
    )
  `;
  let after: Reference | undefined;
  if (cursor) {
    if (cursor.length > 2000) {
      throw new ValidationError("Invalid timeline cursor");
    }
    if (cursor.startsWith("v1:")) {
      try {
        const [type, id, timestamp, kind, recordId, cursorFilter] = cursorSchema.parse(
          JSON.parse(Buffer.from(cursor.slice(3), "base64url").toString("utf8"))
        );
        if (type !== entityType || id !== entityId || cursorFilter !== filter) {
          throw new Error("Timeline mismatch");
        }
        after = { timestamp: new Date(timestamp), kind, id: recordId };
      } catch {
        throw new ValidationError("Invalid timeline cursor");
      }
    } else {
      // Preserve old record-ID cursors, resolving them within the authorized timeline.
      const legacy = await prisma.$queryRaw<Reference[]>`${sources}
        SELECT * FROM timeline WHERE id = ${cursor} LIMIT 1`;
      if (!legacy[0]) {
        throw new ValidationError("Invalid timeline cursor");
      }
      after = legacy[0];
    }
  }
  const boundary = after
    ? Prisma.sql`
    WHERE timestamp < ${after.timestamp} OR (
      timestamp = ${after.timestamp} AND (kind > ${after.kind} OR (kind = ${after.kind} AND id > ${after.id}))
    )
  `
    : Prisma.empty;
  const references = await prisma.$queryRaw<Reference[]>`${sources}
    SELECT * FROM timeline ${boundary}
    ORDER BY timestamp DESC, kind ASC, id ASC LIMIT ${pageSize + 1}
  `;
  const page = references.slice(0, pageSize);
  const [activities, transitions] = await Promise.all([
    prisma.activity.findMany({
      where: { tenantId, id: { in: page.filter((r) => r.kind === "ACTIVITY").map((r) => r.id) } },
    }),
    prisma.dealStageTransition.findMany({
      where: {
        tenantId,
        id: { in: page.filter((r) => r.kind === "STAGE_TRANSITION").map((r) => r.id) },
      },
    }),
  ]);
  const items = new Map<string, TimelineItem>();
  for (const activity of activities) {
    items.set("ACTIVITY:" + activity.id, mapActivity(activity));
  }
  for (const transition of transitions) {
    items.set("STAGE_TRANSITION:" + transition.id, {
      id: transition.id,
      type: "STAGE_TRANSITION",
      timestamp: transition.transitionedAt,
      subject: `Moved from ${transition.fromStageId ?? "new"} to ${transition.toStageId}`,
      body: null,
      actorUserId: transition.transitionedByUserId,
      metadata: { fromStageId: transition.fromStageId, toStageId: transition.toStageId },
    });
  }
  const last = page.at(-1);
  return {
    items: page.flatMap((ref) => {
      const item = items.get(ref.kind + ":" + ref.id);
      return item ? [{ ...item, timestamp: ref.timestamp }] : [];
    }),
    nextCursor:
      references.length > pageSize && last
        ? "v1:" +
          Buffer.from(
            JSON.stringify([
              entityType,
              entityId,
              last.timestamp.toISOString(),
              last.kind,
              last.id,
              filter,
            ])
          ).toString("base64url")
        : null,
  };
}
