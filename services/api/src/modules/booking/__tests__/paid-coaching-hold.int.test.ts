import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { AuditPort } from "@corely/kernel";
import type { GetPublishedSingleSignerTemplateUseCase } from "../../sign/public";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import type { StaffAvailabilityConstraintService } from "../../people/public";
import { BookingSourceAccess } from "../application/use-cases/booking-source-access.usecase";
import {
  GetPaidCoachingServiceUseCase,
  ManagePaidCoachingServiceUseCase,
} from "../application/use-cases/paid-coaching-service.usecase";
import { PaidCoachingPolicyStore } from "../infrastructure/adapters/paid-coaching-policy.store";
import { PrismaResourceRepoAdapter } from "../infrastructure/adapters/prisma-resource-repo.adapter";
import { PrismaServiceRepoAdapter } from "../infrastructure/adapters/prisma-service-repo.adapter";
import { BookingStaffConstraintAdapter } from "../infrastructure/adapters/booking-staff-constraint.adapter";
import { CoachingBookingHolds } from "../infrastructure/adapters/coaching-booking-holds";
import { PrismaBookingRepoAdapter } from "../infrastructure/adapters/prisma-booking-repo.adapter";
import { PrismaHoldRepoAdapter } from "../infrastructure/adapters/prisma-hold-repo.adapter";

const databaseUrl = process.env.OPENBUK_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/openbuk_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);

it.skipIf(!enabled)(
  "serializes paid holds across connections and restores standard booking after holds settle",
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
    let now = new Date(time);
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
      const kv = new PrismaExtKvAdapter(prisma);
      const holdRepo = new PrismaHoldRepoAdapter(prisma, constraints);
      const bookingRepo = new PrismaBookingRepoAdapter(prisma, constraints);
      const clock = { now: () => now };
      const holds = new CoachingBookingHolds(prisma, kv, holdRepo, clock, bookingRepo);
      const services = new PrismaServiceRepoAdapter(prisma);
      const resources = new PrismaResourceRepoAdapter(prisma);
      const policies = new PaidCoachingPolicyStore(kv);
      const uow = new PrismaUnitOfWork(prisma);
      const access = mock<BookingSourceAccess>();
      access.canReadWorkspace.mockResolvedValue(true);
      const templates = mock<GetPublishedSingleSignerTemplateUseCase>();
      templates.execute.mockResolvedValue({ roleId: "client" });
      const manage = new ManagePaidCoachingServiceUseCase(
        services,
        resources,
        bookingRepo,
        policies,
        access,
        templates,
        uow,
        mock<AuditPort>(),
        holdRepo,
        clock,
        mock({ COACHING_APPOINTMENT_PREP_ENABLED: false })
      );
      return {
        holds,
        manage,
        policies,
        uow,
        query: new GetPaidCoachingServiceUseCase(services, resources, policies, bookingRepo),
      };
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
          priceCents: 15000,
          currency: "EUR",
          requiredResourceTypes: ["STAFF"],
          requiredTags: [],
        },
      });
      const a = booking(first);
      const b = booking(second);
      const context = { tenantId, workspaceId, userId: "coach" };
      await a.manage.put(context, serviceOfferingId, {
        resourceId,
        signTemplateId: randomUUID(),
        signTemplateRevision: 1,
        signConsent: "I agree to the coaching agreement.",
        signatureDeadlineMinutesBeforeStart: 60,
        refundPolicy: "FULL_REFUND",
        autoSendAfterPayment: true,
      });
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
      await expect(a.manage.restoreStandard(context, serviceOfferingId)).rejects.toThrow(
        "PaidCoaching:ActiveReservations"
      );
      await expect(
        a.uow.withinTransaction((tx) =>
          a.query.lockForCheckout(tenantId, workspaceId, serviceOfferingId, tx)
        )
      ).resolves.toMatchObject({ priceCents: 15000 });

      const signingDeadline = new Date(time + 60 * 60_000);
      await expect(
        b.uow.withinTransaction((tx) =>
          b.holds.extend({ ...scope, holdId: replacement.id }, signingDeadline, tx)
        )
      ).resolves.toBe(true);
      now = replacement.expiresAt;
      await expect(a.manage.restoreStandard(context, serviceOfferingId)).rejects.toThrow(
        "PaidCoaching:ActiveReservations"
      );

      now = signingDeadline;
      await expect(a.manage.restoreStandard(context, serviceOfferingId)).resolves.toBeNull();
      await expect(
        b.uow.withinTransaction((tx) =>
          b.query.lockForCheckout(tenantId, workspaceId, serviceOfferingId, tx)
        )
      ).resolves.toBeNull();
      await expect(
        b.uow.withinTransaction((tx) =>
          b.holds.extend({ ...scope, holdId: replacement.id }, new Date(time + 90 * 60_000), tx)
        )
      ).resolves.toBe(false);
      expect(await a.holds.get({ ...scope, holdId: replacement.id })).toMatchObject({
        serviceOfferingId,
        expiresAt: signingDeadline,
        bookedByPartyId: clientPartyId,
      });
      expect(await a.holds.get({ ...scope, holdId })).toMatchObject({ status: "CANCELLED" });
      await expect(
        b.uow.withinTransaction((tx) =>
          b.policies.hasHistory(tenantId, workspaceId, serviceOfferingId, tx)
        )
      ).resolves.toBe(true);
      expect(
        await first.bookingServiceOffering.findUnique({ where: { id: serviceOfferingId } })
      ).toMatchObject({ isActive: false });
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
