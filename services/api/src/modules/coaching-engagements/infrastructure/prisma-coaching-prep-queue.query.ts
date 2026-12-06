import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { coachingBookingCheckoutNamespace } from "./persist/coaching-booking-checkout.store";

@Injectable()
export class CoachingPrepQueueQuery {
  constructor(private readonly prisma: PrismaService) {}

  list(limit: number, now = new Date()) {
    const { moduleId, scopePrefix, scopeSuffix } = coachingBookingCheckoutNamespace;
    const time = now.toISOString();
    return this.prisma.$queryRaw<Array<{ id: string; tenantId: string; workspaceId: string }>>`
      SELECT session."id", session."tenantId", session."workspaceId"
      FROM crm."CoachingSession" AS session
      JOIN crm."CoachingEngagement" AS engagement ON engagement."id" = session."engagementId"
      JOIN crm."CoachingOffer" AS offer ON offer."id" = engagement."offerId"
      LEFT JOIN ext."ExtKv" AS checkout
        ON checkout."tenantId" = session."tenantId"
        AND checkout."moduleId" = ${moduleId}
        AND checkout."scope" = ${scopePrefix} || session."workspaceId" || ${scopeSuffix}
        AND checkout."key" = engagement."id"
      WHERE session."status" = 'scheduled'
        AND session."prepRequestedAt" IS NULL
        AND session."prepSubmittedAt" IS NULL
        AND engagement."archivedAt" IS NULL
        AND (engagement."paymentStatus" = 'captured' OR NOT offer."paymentRequired")
        AND (engagement."contractStatus" = 'signed' OR NOT offer."contractRequired")
        AND (
          (checkout."id" IS NULL
            AND offer."prepFormTemplateJson" IS NOT NULL
            AND offer."prepFormTemplateJson" <> 'null'::jsonb
            AND session."startAt" <= ${time}::timestamptz
              + COALESCE(offer."prepFormSendHoursBeforeSession", 0) * interval '1 hour')
          OR
          (checkout."value" ? 'prep'
            AND session."startAt" > ${time}::timestamptz
            AND session."startAt" <= ${time}::timestamptz
              + CASE WHEN jsonb_typeof(checkout."value" #> '{prep,hoursBeforeSession}') = 'number'
                THEN (checkout."value" #>> '{prep,hoursBeforeSession}')::numeric * interval '1 hour'
              END)
        )
      ORDER BY session."startAt", session."id"
      LIMIT ${limit}
    `;
  }
}
