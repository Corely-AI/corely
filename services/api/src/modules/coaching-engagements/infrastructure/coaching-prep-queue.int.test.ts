import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { PrismaService } from "@corely/data";
import { CoachingPrepQueueQuery } from "./prisma-coaching-prep-queue.query";
import { coachingBookingCheckoutNamespace } from "./persist/coaching-booking-checkout.store";

const databaseUrl = process.env.OPENBUK_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/openbuk_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);

it.skipIf(!enabled)(
  "queues due legacy forms and paid snapshots while dropping expired paid forms",
  async () => {
    process.env.DATABASE_URL = databaseUrl;
    const prisma = new PrismaService();
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const now = new Date("2026-12-06T09:00:00Z");
    const template = { title: { en: "Preparation" }, questions: [] };
    const id = () => randomUUID();

    async function create(minutesFromNow: number, prepHours: number | null, paid = false) {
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
          coachUserId: id(),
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
      if (paid) {
        const { moduleId, scopePrefix, scopeSuffix } = coachingBookingCheckoutNamespace;
        await prisma.extKv.create({
          data: {
            tenantId,
            moduleId,
            scope: scopePrefix + workspaceId + scopeSuffix,
            key: engagementId,
            value: { prep: { template, hoursBeforeSession: 2 } },
          },
        });
      }
      return sessionId;
    }

    try {
      await create(-30, 2, true);
      const legacyNull = await create(-10, null);
      const legacyZero = await create(0, 0);
      const snapshotOnly = await create(60, null, true);
      await create(90, 0);
      await create(180, 8, true);
      const queue = await new CoachingPrepQueueQuery(prisma).list(3, now);
      expect(queue).toEqual(
        [legacyNull, legacyZero, snapshotOnly].map((sessionId) => ({
          id: sessionId,
          tenantId,
          workspaceId,
        }))
      );
    } finally {
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.coachingSession.deleteMany({ where: { tenantId } });
      await prisma.coachingEngagement.deleteMany({ where: { tenantId } });
      await prisma.coachingOffer.deleteMany({ where: { tenantId } });
      await prisma.$disconnect();
    }
  },
  20_000
);
