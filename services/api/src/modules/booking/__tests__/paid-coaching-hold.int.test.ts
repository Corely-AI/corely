import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import type { StaffAvailabilityConstraintService } from "../../people/public";
import { BookingStaffConstraintAdapter } from "../infrastructure/adapters/booking-staff-constraint.adapter";
import { CoachingBookingHolds } from "../infrastructure/adapters/coaching-booking-holds";
import { PrismaHoldRepoAdapter } from "../infrastructure/adapters/prisma-hold-repo.adapter";

const databaseUrl = process.env.OPENBUK_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/openbuk_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);

it.skipIf(!enabled)(
  "reserves one paid slot across connections and releases it on cancellation",
  async () => {
    process.env.DATABASE_URL = databaseUrl;
    const first = new PrismaService();
    const second = new PrismaService();
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const resourceId = randomUUID();
    const serviceOfferingId = randomUUID();
    const clientPartyId = randomUUID();
    const time = Date.now();
    const scope = {
      tenantId,
      workspaceId,
      resourceId,
      serviceOfferingId,
      clientPartyId,
      clientName: "Coach Client",
      clientEmail: "coach-client@example.test",
      startAt: new Date(time + 120 * 60_000),
      endAt: new Date(time + 165 * 60_000),
      expiresAt: new Date(time + 10 * 60_000),
    };
    function booking(prisma: PrismaService) {
      const staff = { assertAvailable: vi.fn() } as unknown as StaffAvailabilityConstraintService;
      const constraints = new BookingStaffConstraintAdapter(prisma, staff);
      const holds = new CoachingBookingHolds(
        prisma,
        new PrismaExtKvAdapter(prisma),
        new PrismaHoldRepoAdapter(prisma, constraints),
        { now: () => new Date() }
      );
      return { holds, uow: new PrismaUnitOfWork(prisma) };
    }
    try {
      await first.bookingResource.create({
        data: { id: resourceId, tenantId, workspaceId, name: "Coach", type: "STAFF", tags: [] },
      });
      await first.bookingServiceOffering.create({
        data: {
          id: serviceOfferingId,
          tenantId,
          workspaceId,
          name: "Coaching",
          isActive: false,
          durationMinutes: 45,
          requiredResourceTypes: ["STAFF"],
          requiredTags: [],
        },
      });
      const a = booking(first);
      const b = booking(second);
      const results = await Promise.allSettled(
        [a, b].map(({ holds, uow }) =>
          uow.withinTransaction((tx) => holds.create({ ...scope, holdId: randomUUID() }, tx))
        )
      );
      const successes = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : []
      );
      expect(successes).toHaveLength(1);
      expect(results.find((result) => result.status === "rejected")).toMatchObject({
        reason: { message: "Booking:SlotUnavailable" },
      });
      const holdId = successes[0].id;
      expect(await b.holds.get({ ...scope, workspaceId: randomUUID(), holdId })).toBeNull();
      expect(await a.uow.withinTransaction((tx) => a.holds.cancel({ ...scope, holdId }, tx))).toBe(
        true
      );
      const replacement = await b.uow.withinTransaction((tx) =>
        b.holds.create({ ...scope, holdId: randomUUID() }, tx)
      );
      expect(replacement.bookedByPartyId).toBe(clientPartyId);
    } finally {
      await first.extKv.deleteMany({ where: { tenantId } });
      await first.bookingHold.deleteMany({ where: { tenantId } });
      await first.bookingServiceOffering.deleteMany({ where: { tenantId } });
      await first.bookingResource.deleteMany({ where: { tenantId } });
      await Promise.all([first.$disconnect(), second.$disconnect()]);
    }
  },
  20_000
);
