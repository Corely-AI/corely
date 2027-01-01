import { randomUUID } from "node:crypto";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import type { AuditPort, IdempotencyStoragePort, OutboxPort } from "@corely/kernel";
import { expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { StaffAvailabilityConstraintService } from "../../people/public";
import { CoachingBookingHolds, CreateBookingUseCase } from "../../booking/public";
import { BookingStaffConstraintAdapter } from "../../booking/infrastructure/adapters/booking-staff-constraint.adapter";
import { PrismaBookingRepoAdapter } from "../../booking/infrastructure/adapters/prisma-booking-repo.adapter";
import { PrismaHoldRepoAdapter } from "../../booking/infrastructure/adapters/prisma-hold-repo.adapter";
import { CoachingProgrammes } from "../application/coaching-programmes";
import { CoachingBookingCheckoutStore } from "./persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "./persist/prisma-coaching-engagement-repository.adapter";

const databaseUrl = process.env.OPENBUK_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/openbuk_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);
type Deps = ConstructorParameters<typeof CoachingProgrammes>;

it.skipIf(!enabled)(
  "books a programme around a clash, survives a retry and lets the coach fill the gap",
  async () => {
    process.env.DATABASE_URL = databaseUrl;
    const prisma = new PrismaService();
    const id = () => randomUUID();
    const [tenantId, workspaceId, engagementId, offerId, resourceId, serviceOfferingId] =
      Array.from({ length: 6 }, id);
    const [clientPartyId, firstHoldId, firstBookingId] = [id(), id(), id()];
    const scope = { tenantId, workspaceId, engagementId };
    const now = new Date("2031-03-01T09:00:00.000Z");
    const firstStartAt = new Date("2031-03-17T09:00:00.000Z"); // 10:00 in Berlin, before DST
    const minutes = (from: Date, count: number) => new Date(from.getTime() + count * 60_000);
    const clock = { now: () => now };
    const outbox = mock<OutboxPort>();
    const audit = mock<AuditPort>();
    const constraints = new BookingStaffConstraintAdapter(prisma, {
      assertAvailable: vi.fn(),
    } as unknown as StaffAvailabilityConstraintService);
    const kv = new PrismaExtKvAdapter(prisma);
    const holdRepo = new PrismaHoldRepoAdapter(prisma, constraints);
    const bookingRepo = new PrismaBookingRepoAdapter(prisma, constraints);
    const holds = new CoachingBookingHolds(prisma, kv, holdRepo, clock, bookingRepo);
    const uow = new PrismaUnitOfWork(prisma);
    const repo = new PrismaCoachingEngagementRepositoryAdapter(prisma, holds);
    const checkouts = new CoachingBookingCheckoutStore(kv, prisma);
    const availability = mock<Deps[5]>();
    availability.hasBlackout.mockResolvedValue(false);
    const meetings = mock<Deps[4]>();
    const programmes = new CoachingProgrammes(
      repo,
      checkouts,
      holds,
      new CreateBookingUseCase(
        bookingRepo,
        holdRepo,
        audit,
        outbox,
        mock<IdempotencyStoragePort>(),
        { newId: id },
        clock,
        uow
      ),
      meetings,
      availability,
      uow,
      outbox,
      audit,
      clock,
      { newId: id }
    );
    const coach = { tenantId, workspaceId, userId: "coach", roles: [] };

    try {
      await prisma.bookingResource.create({
        data: { id: resourceId, tenantId, workspaceId, name: "Coach", type: "STAFF", tags: [] },
      });
      await prisma.bookingServiceOffering.create({
        data: {
          id: serviceOfferingId,
          tenantId,
          workspaceId,
          name: "Programme",
          isActive: false,
          durationMinutes: 45,
          requiredResourceTypes: ["STAFF"],
          requiredTags: [],
        },
      });
      await prisma.coachingOffer.create({
        data: {
          id: offerId,
          tenantId,
          workspaceId,
          titleJson: { en: "Programme" },
          currency: "EUR",
          priceCents: 90000,
          sessionDurationMinutes: 45,
        },
      });
      await prisma.coachingEngagement.create({
        data: {
          id: engagementId,
          tenantId,
          workspaceId,
          offerId,
          clientPartyId,
          coachUserId: "coach",
          paymentStatus: "captured",
          contractStatus: "signed",
          status: "confirmed",
        },
      });
      await prisma.coachingPayment.create({
        data: {
          id: id(),
          tenantId,
          workspaceId,
          engagementId,
          provider: "stripe",
          status: "captured",
          amountCents: 90000,
          currency: "EUR",
        },
      });
      await uow.withinTransaction(async (tx) => {
        await repo.createSession(
          {
            id: id(),
            ...scope,
            status: "scheduled",
            sequenceNo: 1,
            startAt: firstStartAt,
            endAt: minutes(firstStartAt, 45),
          } as Parameters<typeof repo.createSession>[0],
          tx
        );
        await checkouts.save(
          scope,
          {
            bookingHoldId: firstHoldId,
            serviceOfferingId,
            clientPartyId,
            clientName: "Client",
            clientEmail: "client@example.test",
            coachUserId: "coach",
            authorizedByUserId: "coach",
            signTemplateId: id(),
            signTemplateRevision: 1,
            signRoleId: "client",
            signConsent: "I agree.",
            signatureDeadline: now.toISOString(),
            checkoutExpiresAt: now.toISOString(),
            prep: {
              template: {
                title: { en: "Preparation" },
                questions: [
                  {
                    key: "goal",
                    label: { en: "Goal" },
                    type: "long_text",
                    required: true,
                    options: [],
                  },
                ],
              },
              hoursBeforeSession: 48,
              emailSubject: "Prepare",
              emailBody: "Prepare",
            },
            programme: {
              sessionCount: 4,
              intervalWeeks: 1,
              timezone: "Europe/Berlin",
              firstStartAt: firstStartAt.toISOString(),
              durationMinutes: 45,
              bufferBeforeMinutes: 0,
              bufferAfterMinutes: 15,
              resourceId,
            },
          } as Parameters<typeof checkouts.save>[1],
          tx
        );
      });
      const occupy = async (holdId: string, bookingId: string, startAt: Date) => {
        const interval = { startAt, endAt: minutes(startAt, 60) };
        await prisma.bookingHold.create({
          data: {
            id: holdId,
            tenantId,
            workspaceId,
            status: "CONFIRMED",
            confirmedBookingId: bookingId,
            bookedByPartyId: clientPartyId,
            resourceIds: [resourceId],
            expiresAt: now,
            ...interval,
          },
        });
        await prisma.booking.create({
          data: {
            id: bookingId,
            tenantId,
            workspaceId,
            holdId,
            bookedByPartyId: clientPartyId,
            status: "CONFIRMED",
            ...interval,
            allocations: {
              create: { id: id(), tenantId, resourceId, role: "PRIMARY", ...interval },
            },
          },
        });
        await kv.set({
          tenantId,
          moduleId: "booking",
          scope: `workspace:${workspaceId}:coaching-holds`,
          key: holdId,
          value: true,
        });
      };
      await occupy(firstHoldId, firstBookingId, firstStartAt);
      // Another client already has the coach in week 3.
      await occupy(id(), id(), new Date("2031-03-31T08:30:00.000Z"));

      await programmes.scheduleAll(scope);
      const booked = await prisma.coachingSession.findMany({
        where: { engagementId },
        orderBy: { sequenceNo: "asc" },
      });
      expect(booked.map(({ sequenceNo, startAt }) => [sequenceNo, startAt.toISOString()])).toEqual([
        [1, "2031-03-17T09:00:00.000Z"],
        [2, "2031-03-24T09:00:00.000Z"],
        [4, "2031-04-07T08:00:00.000Z"], // Still 10:00 in Berlin after the clocks change.
      ]);
      const prepEvents = () =>
        outbox.enqueue.mock.calls.filter(
          ([event]) => event.availableAt && "sessionId" in (event.payload as object)
        );
      expect(prepEvents().map(([event]) => event.availableAt?.toISOString())).toEqual([
        "2031-03-22T09:00:00.000Z",
        "2031-04-05T08:00:00.000Z",
      ]);
      expect(meetings.assignHost).toHaveBeenCalledTimes(2);

      await programmes.scheduleAll(scope);
      expect(await prisma.coachingSession.count({ where: { engagementId } })).toBe(3);
      expect(await prisma.booking.count({ where: { tenantId } })).toBe(4);
      await expect(programmes.describe(scope)).resolves.toMatchObject({
        sessionCount: 4,
        toSchedule: [{ sequenceNo: 3, suggestedStartAt: "2031-03-31T08:00:00.000Z" }],
      });

      const pick = (sequenceNo: number, startAt: string, context = coach) =>
        programmes.scheduleOne({ engagementId, sequenceNo, startAt }, context);
      await expect(
        pick(3, "2031-04-01T08:00:00.000Z", { ...coach, userId: "another-coach" })
      ).rejects.toThrow("not found");
      await expect(pick(3, "2031-03-31T08:00:00.000Z")).rejects.toThrow("SlotUnavailable");
      await expect(pick(2, "2031-04-01T08:00:00.000Z")).rejects.toThrow("already has");
      await expect(pick(5, "2031-04-01T08:00:00.000Z")).rejects.toThrow("no session");
      await pick(3, "2031-04-01T08:00:00.000Z");
      expect((await programmes.describe(scope))?.toSchedule).toEqual([]);

      // A cancelled appointment returns to the coach's list and keeps the same session.
      const second = booked[1];
      await prisma.booking.updateMany({
        where: { tenantId, holdId: second.bookingHoldId },
        data: { status: "CANCELLED" },
      });
      await prisma.bookingAllocation.deleteMany({
        where: { booking: { holdId: second.bookingHoldId } },
      });
      expect((await programmes.describe(scope))?.toSchedule).toMatchObject([{ sequenceNo: 2 }]);
      const moved = await pick(2, "2031-03-25T09:00:00.000Z");
      expect(moved.id).toBe(second.id);
      expect(
        await repo.hasCoachSessionConflict(
          tenantId,
          "coach",
          new Date("2031-03-25T09:30:00.000Z"),
          new Date("2031-03-25T10:30:00.000Z")
        )
      ).toBe(true);
      expect((await programmes.schedule(scope))?.sessions).toHaveLength(4);

      // The service returns to standard booking and part of the price is refunded.
      await prisma.bookingServiceOffering.update({
        where: { id: serviceOfferingId },
        data: { isActive: true },
      });
      const refund = (refundedAmountCents: number) =>
        prisma.coachingPayment.updateMany({
          where: { engagementId },
          data: { status: "refunded", refundedAmountCents },
        });
      const cancel = async (holdId: string | null) => {
        await prisma.booking.updateMany({
          where: { tenantId, holdId },
          data: { status: "CANCELLED" },
        });
        await prisma.bookingAllocation.deleteMany({ where: { booking: { holdId } } });
      };
      await refund(7500);
      await cancel(booked[2].bookingHoldId);
      const last = await pick(4, "2031-04-08T08:00:00.000Z");
      expect(last.id).toBe(booked[2].id);

      await refund(90000);
      await cancel(last.bookingHoldId ?? null);
      await expect(pick(4, "2031-04-09T08:00:00.000Z")).rejects.toThrow("no session");
      expect((await programmes.describe(scope))?.toSchedule).toEqual([]);
      await expect(programmes.schedule(scope)).resolves.toBeNull();
    } finally {
      await prisma.$disconnect();
    }
  },
  60_000
);
