import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { type PrismaService } from "@corely/data";
import { StaffProfileSchema, type PlannedShiftInput } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { PublishNotificationUseCase } from "../../notifications/public";
import { PrismaNotificationRepository } from "../../notifications/infrastructure/prisma-notification.repository";
import { StaffAvailabilityConstraintService, StaffRosterLinks } from "../../people/public";
import { StaffOperationsLookup } from "../../people/public";
import { ExtStaffAbsenceAdapter } from "../../people/infrastructure/ext-staff-absence.adapter";
import { ExtStaffAvailabilityAdapter } from "../../people/infrastructure/ext-staff-availability.adapter";
import { StaffBookingAdapter } from "../../booking/public";
import { BookingStaffConstraintAdapter } from "../../booking/infrastructure/adapters/booking-staff-constraint.adapter";
import { BookingStaffWindows } from "../../booking/infrastructure/adapters/booking-staff-windows";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { MyShiftsController } from "../adapters/http/my-shifts.controller";
import { RosterBookingController } from "../adapters/http/roster-booking.controller";
import { ShiftsSettingsController } from "../adapters/http/shifts-settings.controller";
import { MyShiftsUseCase } from "../application/my-shifts.usecase";
import { RosterBookingExceptionsUseCase } from "../application/roster-booking-exceptions.usecase";
import { RosterPublishPreviewUseCase } from "../application/roster-publish-preview.usecase";
import { ShiftsPublicationNotifier } from "../application/shifts-publication-notifier.service";
import { ShiftsPublishedSchedule } from "../application/shifts-published-schedule.service";
import { ShiftsSettingsUseCase } from "../application/shifts-settings.usecase";
import { ExtShiftsSettingsAdapter } from "../infrastructure/ext-shifts-settings.adapter";
import { shiftsFixture } from "./shifts-fixture";

/**
 * SHIFT-03 fixture on top of the SHIFT-01 one: a staff member linked to the `staff` account and to
 * a STAFF Booking resource with weekday People availability, plus the publication, booking-policy
 * and self-service use cases and their HTTP controllers.
 */
export async function publicationFixture(prisma: PrismaService) {
  const base = await shiftsFixture(prisma);
  const scope = { tenantId: base.tenantA, workspaceId: base.workspaceA };
  const resourceId = randomUUID();
  const unlinkedResourceId = randomUUID();
  for (const [id, name] of [
    [resourceId, "Lena (staff resource)"],
    [unlinkedResourceId, "Room 1"],
  ]) {
    await prisma.bookingResource.create({
      data: {
        id,
        tenantId: base.tenantA,
        workspaceId: base.workspaceA,
        name,
        type: "STAFF",
        tags: [],
      },
    });
  }
  const now = "2026-11-01T09:00:00.000Z";
  const lena = StaffProfileSchema.parse({
    id: randomUUID(),
    workspaceId: base.workspaceA,
    displayName: "Lena",
    accountId: base.users.staff,
    resourceId,
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  });
  // Ben gets a linked account too so notifications can reach more than one person.
  const benLinked = StaffProfileSchema.parse({
    ...base.ben,
    accountId: base.users.viewer,
    version: 2,
  });
  await base.staffRepo.transaction(scope, async (tx) => {
    await base.staffRepo.save(scope, lena, tx);
    await base.staffRepo.save(scope, benLinked, tx);
  });
  const availability = new ExtStaffAvailabilityAdapter(base.kv);
  await prisma.$transaction(async (client) => {
    await availability.save(
      scope,
      lena.id,
      {
        version: 1,
        plans: [
          {
            revision: 1,
            startsAt: "2026-11-01T00:00:00.000Z",
            endsAt: null,
            pattern: {
              timezone: "Europe/Berlin",
              effectiveFrom: "2026-11-01",
              effectiveUntil: null,
              weeklyHours: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
                dayOfWeek,
                startTime: "08:00",
                endTime: "20:00",
              })),
              exceptions: [],
            },
          },
        ],
      },
      client as unknown as TransactionContext
    );
  });

  const settingsRepo = new ExtShiftsSettingsAdapter(base.kv);
  const links = new StaffRosterLinks(base.staffRepo);
  const schedule = new ShiftsPublishedSchedule(base.repo, settingsRepo, links, base.entitlements);
  const peopleWindows = new StaffAvailabilityConstraintService(
    base.staffRepo,
    availability,
    new ExtStaffAbsenceAdapter(prisma, base.kv)
  );
  const bookingWindows = new BookingStaffWindows(peopleWindows, schedule);
  const bookingConstraint = new BookingStaffConstraintAdapter(prisma, peopleWindows, schedule);
  const settings = new ShiftsSettingsUseCase(
    settingsRepo,
    base.access,
    base.runner,
    base.audit,
    base.clock
  );
  const notifier = new ShiftsPublicationNotifier(
    base.repo,
    settingsRepo,
    links,
    base.access,
    base.clock
  );
  const notifications = new PublishNotificationUseCase(new PrismaNotificationRepository(prisma));
  const deliver = (payload: unknown) =>
    notifier.deliver(base.tenantA, payload, (notification, tx) =>
      notifications.execute(notification, tx)
    );
  const preview = new RosterPublishPreviewUseCase(base.repo, base.access, base.clock);
  const exceptions = new RosterBookingExceptionsUseCase(
    base.repo,
    settingsRepo,
    links,
    new StaffBookingAdapter(prisma),
    schedule,
    base.access,
    base.clock
  );
  const myShifts = new MyShiftsUseCase(
    base.repo,
    new StaffOperationsLookup(base.staffRepo),
    base.access,
    base.clock
  );

  const module = await Test.createTestingModule({
    controllers: [ShiftsSettingsController, MyShiftsController, RosterBookingController],
    providers: [
      { provide: ShiftsSettingsUseCase, useValue: settings },
      { provide: MyShiftsUseCase, useValue: myShifts },
      { provide: RosterPublishPreviewUseCase, useValue: preview },
      { provide: RosterBookingExceptionsUseCase, useValue: exceptions },
      { provide: AuthGuard, useValue: base.auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(base.auth)
    .compile();
  const app = module.createNestApplication();
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  const ctx = base.ctx;
  let keySeq = 0;
  const key = () => `shift03-${++keySeq}-${randomUUID()}`;
  const createPeriod = (name = "Week 50") =>
    base.periods.create(
      { name, timezone: "Europe/Berlin", startDate: "2026-12-07", endDate: "2026-12-13" },
      key(),
      ctx()
    );
  const addShift = async (periodId: string, shift: PlannedShiftInput) => {
    const period = await base.periods.detail(periodId, ctx());
    // SHIFT-02 warns about shifts outside Lena's weekday pattern; these fixtures accept them.
    return base.shifts.add(
      periodId,
      { version: period.version, shift, acknowledgeWarnings: true },
      key(),
      ctx()
    );
  };
  const publish = async (periodId: string) => {
    const period = await base.periods.detail(periodId, ctx());
    return base.publications.publish(periodId, { version: period.version }, key(), ctx());
  };
  const setPolicy = async (bookingConstraint: "NONE" | "PUBLISHED_SHIFTS") => {
    const current = await settings.get(ctx());
    return settings.update({ version: current.version, bookingConstraint }, key(), ctx());
  };
  const publishedEvents = async () =>
    (
      await prisma.outboxEvent.findMany({
        where: { tenantId: base.tenantA, eventType: "shifts.roster.published" },
        orderBy: { createdAt: "asc" },
      })
    ).map(
      (event) =>
        JSON.parse(event.payloadJson) as {
          periodId: string;
          version: number;
          affectedStaffIds?: string[];
        }
    );

  async function cleanup() {
    await app.close();
    await prisma.notificationRecipient.deleteMany({ where: { tenantId: base.tenantA } });
    await prisma.notification.deleteMany({ where: { tenantId: base.tenantA } });
    await prisma.bookingAllocation.deleteMany({ where: { tenantId: base.tenantA } });
    await prisma.booking.deleteMany({ where: { tenantId: base.tenantA } });
    await prisma.bookingHold.deleteMany({ where: { tenantId: base.tenantA } });
    await prisma.bookingResource.deleteMany({ where: { tenantId: base.tenantA } });
    await base.cleanup();
  }

  return {
    ...base,
    app,
    baseApp: base.app,
    scope,
    lena,
    resourceId,
    unlinkedResourceId,
    settingsRepo,
    schedule,
    peopleWindows,
    bookingWindows,
    bookingConstraint,
    settings,
    notifier,
    deliver,
    preview,
    exceptions,
    myShifts,
    key,
    createPeriod,
    addShift,
    publish,
    setPolicy,
    publishedEvents,
    cleanup,
  };
}
export type PublicationFixture = Awaited<ReturnType<typeof publicationFixture>>;
