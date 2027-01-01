import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { CoachingBookingHolds } from "../../booking/public";
import { coachingPrepDueAt, coachingSessionTimes } from "../application/coaching-session-times";
import { coachingBookingCheckoutNamespace } from "./persist/coaching-booking-checkout.store";

type SessionKey = { id: string; tenantId: string; workspaceId: string };
type Candidate = SessionKey & {
  startAt: Date;
  endAt: Date;
  holdId: string | null;
  prepHours: number | null;
};

@Injectable()
export class CoachingPrepQueueQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: CoachingBookingHolds
  ) {}

  async list(limit: number, now = new Date()): Promise<SessionKey[]> {
    const due: SessionKey[] = [];
    let cursor: Candidate | undefined;
    const batchSize = Math.max(100, limit);
    while (due.length < limit) {
      const batch = await this.candidates(now, batchSize, cursor);
      const scopes = new Map<
        string,
        { tenantId: string; workspaceId: string; holdIds: string[] }
      >();
      for (const { holdId, tenantId, workspaceId } of batch) {
        if (holdId) {
          const key = JSON.stringify([tenantId, workspaceId]);
          const scope = scopes.get(key) ?? { tenantId, workspaceId, holdIds: [] };
          scope.holdIds.push(holdId);
          scopes.set(key, scope);
        }
      }
      const appointments = new Map<
        string,
        Map<string, Awaited<ReturnType<CoachingBookingHolds["listAppointments"]>>[number]>
      >();
      for (const [key, scope] of scopes) {
        const holds = await this.bookings.listAppointments(scope);
        appointments.set(key, new Map(holds.map((hold) => [hold.id, hold])));
      }

      for (const candidate of batch) {
        const { id, tenantId, workspaceId, holdId, prepHours } = candidate;
        if (holdId) {
          const hold = appointments.get(JSON.stringify([tenantId, workspaceId]))?.get(holdId);
          if (hold?.status !== "CONFIRMED" || hold.booking?.status !== "CONFIRMED") {
            continue;
          }
          const { startAt } = coachingSessionTimes(candidate, hold, hold.booking);
          if (startAt <= now || coachingPrepDueAt(startAt, prepHours) > now) {
            continue;
          }
        }
        due.push({ id, tenantId, workspaceId });
        if (due.length === limit) {
          return due;
        }
      }
      if (batch.length < batchSize) {
        break;
      }
      cursor = batch.at(-1);
    }
    return due;
  }

  private candidates(now: Date, limit: number, cursor?: Candidate) {
    const { moduleId, scopePrefix, scopeSuffix } = coachingBookingCheckoutNamespace;
    return this.prisma.$queryRaw<Candidate[]>`
      SELECT session."id", session."tenantId", session."workspaceId", session."startAt", session."endAt",
        COALESCE(session."bookingHoldId", checkout.value ->> 'bookingHoldId') AS "holdId",
        CASE WHEN jsonb_typeof(checkout.value #> '{prep,hoursBeforeSession}') = 'number'
          THEN (checkout.value #>> '{prep,hoursBeforeSession}')::double precision END AS "prepHours"
      FROM crm."CoachingSession" AS session
      JOIN crm."CoachingEngagement" AS engagement ON engagement."id" = session."engagementId"
        AND engagement."tenantId" = session."tenantId" AND engagement."workspaceId" = session."workspaceId"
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
        AND (${cursor?.id ?? null}::text IS NULL
          OR (session."startAt", session."id") > (${cursor?.startAt ?? null}::timestamptz, ${cursor?.id ?? null}))
        AND (
          (checkout."id" IS NULL
            AND offer."prepFormTemplateJson" IS NOT NULL
            AND offer."prepFormTemplateJson" <> 'null'::jsonb
            AND session."startAt" <= ${now}::timestamptz + COALESCE(offer."prepFormSendHoursBeforeSession", 0) * interval '1 hour')
          OR
          (checkout.value ->> 'bookingHoldId' IS NOT NULL
            AND jsonb_typeof(checkout.value #> '{prep,hoursBeforeSession}') = 'number')
        )
      ORDER BY session."startAt", session."id"
      LIMIT ${limit}
    `;
  }
}
