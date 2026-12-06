import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { PrismaExtKvAdapter, PrismaService } from "@corely/data";
import { mock } from "vitest-mock-extended";
import { CoachingBookingHolds } from "../../booking/public";
import { PrismaCoachingEngagementRepositoryAdapter } from "./persist/prisma-coaching-engagement-repository.adapter";
import { CoachingPrepQueueQuery } from "./prisma-coaching-prep-queue.query";
import { coachingBookingCheckoutNamespace } from "./persist/coaching-booking-checkout.store";

const databaseUrl = process.env.OPENBUK_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/openbuk_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);

it.skipIf(!enabled)(
  "uses canonical appointment times for preparation and coach conflicts",
  async () => {
    process.env.DATABASE_URL = databaseUrl;
    const prisma = new PrismaService();
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const now = new Date("2026-12-06T09:00:00Z");
    const template = { title: { en: "Preparation" }, questions: [] };
    const id = () => randomUUID();

    async function create(
      minutesFromNow: number,
      prepHours: number | null,
      canonicalMinutes?: number
    ) {
      const paid = canonicalMinutes !== undefined;
      const coachUserId = id();
      const offerId = id();
      const engagementId = id();
      const sessionId = id();
      const startAt = new Date(now.getTime() + minutesFromNow * 60_000);
      await prisma.coachingOffer.create({
        data: {
          id: offerId,
          tenantId,
          workspaceId,
          titleJson: { en: "Coaching" },
          currency: "EUR",
          priceCents: 15000,
          sessionDurationMinutes: 45,
          ...(paid ? {} : { prepFormTemplateJson: template }),
          prepFormSendHoursBeforeSession: prepHours,
        },
      });
      await prisma.coachingEngagement.create({
        data: {
          id: engagementId,
          tenantId,
          workspaceId,
          offerId,
          clientPartyId: id(),
          coachUserId,
          paymentStatus: "captured",
          contractStatus: "signed",
        },
      });
      await prisma.coachingSession.create({
        data: {
          id: sessionId,
          tenantId,
          workspaceId,
          engagementId,
          startAt,
          endAt: new Date(startAt.getTime() + 45 * 60_000),
        },
      });
      if (canonicalMinutes !== undefined) {
        const bookingId = id();
        const holdId = id();
        const canonicalStart = new Date(now.getTime() + canonicalMinutes * 60_000);
        await prisma.bookingHold.create({
          data: {
            id: holdId,
            tenantId,
            workspaceId,
            status: "CONFIRMED",
            confirmedBookingId: bookingId,
            startAt,
            endAt: new Date(startAt.getTime() + 45 * 60_000),
            expiresAt: now,
          },
        });
        await prisma.booking.create({
          data: {
            id: bookingId,
            tenantId,
            workspaceId,
            holdId,
            status: "CONFIRMED",
            startAt: canonicalStart,
            endAt: new Date(canonicalStart.getTime() + 45 * 60_000),
          },
        });
        await prisma.extKv.create({
          data: {
            tenantId,
            moduleId: "booking",
            scope: "workspace:" + workspaceId + ":coaching-holds",
            key: holdId,
            value: true,
          },
        });
        const { moduleId, scopePrefix, scopeSuffix } = coachingBookingCheckoutNamespace;
        await prisma.extKv.create({
          data: {
            tenantId,
            moduleId,
            scope: scopePrefix + workspaceId + scopeSuffix,
            key: engagementId,
            value: { bookingHoldId: holdId, prep: { template, hoursBeforeSession: 2 } },
          },
        });
      }
      return { sessionId, coachUserId, startAt };
    }

    try {
      await create(-30, 2, -30);
      const legacyNull = await create(-10, null);
      const legacyZero = await create(0, 0);
      await create(60, null, 180);
      await create(90, 0);
      const rescheduled = await create(180, 8, 60);
      const booking = new CoachingBookingHolds(
        prisma,
        new PrismaExtKvAdapter(prisma),
        mock(),
        { now: () => now },
        mock()
      );
      const queue = await new CoachingPrepQueueQuery(prisma, booking).list(4, now);
      expect(queue).toEqual(
        [legacyNull, legacyZero, rescheduled].map(({ sessionId }) => ({
          id: sessionId,
          tenantId,
          workspaceId,
        }))
      );
      const repo = new PrismaCoachingEngagementRepositoryAdapter(prisma, booking);
      const oneMinuteAfter = (date: Date) => new Date(date.getTime() + 60_000);
      const currentStart = new Date(now.getTime() + 60 * 60_000);
      await expect(
        repo.hasCoachSessionConflict(
          tenantId,
          rescheduled.coachUserId,
          rescheduled.startAt,
          oneMinuteAfter(rescheduled.startAt)
        )
      ).resolves.toBe(false);
      await expect(
        repo.hasCoachSessionConflict(
          tenantId,
          rescheduled.coachUserId,
          currentStart,
          oneMinuteAfter(currentStart)
        )
      ).resolves.toBe(true);
    } finally {
      await prisma.booking.deleteMany({ where: { tenantId } });
      await prisma.bookingHold.deleteMany({ where: { tenantId } });
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.coachingSession.deleteMany({ where: { tenantId } });
      await prisma.coachingEngagement.deleteMany({ where: { tenantId } });
      await prisma.coachingOffer.deleteMany({ where: { tenantId } });
      await prisma.$disconnect();
    }
  },
  20_000
);
