import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { BookingAllocation, BookingEntity } from "../../booking/domain/booking.entities";
import { PrismaBookingRepoAdapter } from "../../booking/infrastructure/adapters/prisma-booking-repo.adapter";
import { publicationFixture, type PublicationFixture } from "./publication-fixture";
import { retryWriteConflict, shiftsTestDatabase } from "./shifts-fixture";

const url = shiftsTestDatabase();
const at = (value: string) => new Date(value);
// Monday 2026-12-07 in Europe/Berlin (UTC+1).
const monday = (from: string, to: string): [Date, Date] => [
  at(`2026-12-07T${from}:00Z`),
  at(`2026-12-07T${to}:00Z`),
];

describe.skipIf(!url)("Shifts publication → Booking (PostgreSQL)", () => {
  let prisma: PrismaService;
  let f: PublicationFixture;
  let periodId: string;

  const assertBookable = (resourceId: string, from: Date, to: Date) =>
    prisma.$transaction((client) =>
      f.bookingConstraint.assertAvailable(
        f.tenantA,
        f.workspaceA,
        resourceId,
        from,
        to,
        client as unknown as TransactionContext
      )
    );
  const windows = (resourceId: string) =>
    f.bookingWindows.windows(
      f.scope,
      resourceId,
      at("2026-12-07T00:00:00Z"),
      at("2026-12-08T00:00:00Z")
    );

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    prisma = new PrismaService();
    await prisma.$connect();
  });

  beforeEach(async () => {
    f = await publicationFixture(prisma);
    periodId = (await f.createPeriod()).id;
    await f.addShift(periodId, {
      date: "2026-12-07",
      startTime: "09:00",
      endTime: "13:00",
      label: "Front desk",
      staffId: f.lena.id,
    });
    await f.publish(periodId);
  });

  afterEach(async () => {
    await f?.cleanup();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("leaves Booking unchanged under the default NONE policy", async () => {
    expect((await f.settings.get(f.ctx())).bookingConstraint).toBe("NONE");
    const people = await f.peopleWindows.windows(
      f.scope,
      f.resourceId,
      at("2026-12-07T00:00:00Z"),
      at("2026-12-08T00:00:00Z")
    );
    // Identical result object shape and values: the Shifts read path returns null and is ignored.
    expect(await windows(f.resourceId)).toEqual(people);
    expect(people).toEqual([
      { startAt: "2026-12-07T07:00:00.000Z", endAt: "2026-12-07T19:00:00.000Z" },
    ]);
    expect(
      await f.schedule.bookingWindows(f.scope, f.resourceId, ...monday("00:00", "23:00"))
    ).toBeNull();
    await expect(
      assertBookable(f.resourceId, ...monday("15:00", "16:00"))
    ).resolves.toBeUndefined();
  });

  it("restricts staff-linked resources to published shifts ∩ People windows under PUBLISHED_SHIFTS", async () => {
    const updated = await f.setPolicy("PUBLISHED_SHIFTS");
    expect(updated).toMatchObject({ bookingConstraint: "PUBLISHED_SHIFTS", version: 2 });
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: f.tenantA, action: "shifts.settings.updated" },
    });
    expect(JSON.parse(audit?.details ?? "{}")).toMatchObject({
      previousBookingConstraint: "NONE",
      bookingConstraint: "PUBLISHED_SHIFTS",
    });
    expect(await windows(f.resourceId)).toEqual([
      { startAt: "2026-12-07T08:00:00.000Z", endAt: "2026-12-07T12:00:00.000Z" },
    ]);
    await expect(
      assertBookable(f.resourceId, ...monday("09:00", "10:00"))
    ).resolves.toBeUndefined();
    await expect(assertBookable(f.resourceId, ...monday("11:30", "12:30"))).rejects.toThrow(
      "Booking:StaffUnavailable"
    );
    await expect(assertBookable(f.resourceId, ...monday("15:00", "16:00"))).rejects.toThrow(
      "Booking:StaffUnavailable"
    );
    // Resources no staff profile links to keep their Booking-only rules.
    expect(
      await f.schedule.bookingWindows(f.scope, f.unlinkedResourceId, ...monday("00:00", "23:00"))
    ).toBeNull();
    await expect(
      assertBookable(f.unlinkedResourceId, ...monday("15:00", "16:00"))
    ).resolves.toBeUndefined();
  });

  it("never lets draft roster changes change reservable slots", async () => {
    await f.setPolicy("PUBLISHED_SHIFTS");
    await f.addShift(periodId, {
      date: "2026-12-07",
      startTime: "15:00",
      endTime: "18:00",
      label: "Late desk",
      staffId: f.lena.id,
    });
    await expect(assertBookable(f.resourceId, ...monday("15:00", "16:00"))).rejects.toThrow(
      "Booking:StaffUnavailable"
    );
    expect(await windows(f.resourceId)).toHaveLength(1);
    await f.publish(periodId);
    await expect(
      assertBookable(f.resourceId, ...monday("15:00", "16:00"))
    ).resolves.toBeUndefined();
    expect(await windows(f.resourceId)).toEqual([
      { startAt: "2026-12-07T08:00:00.000Z", endAt: "2026-12-07T12:00:00.000Z" },
      { startAt: "2026-12-07T14:00:00.000Z", endAt: "2026-12-07T17:00:00.000Z" },
    ]);
  });

  it.each(["removed shift", "archived staff"])(
    "reports uncovered bookings without cancelling them (%s)",
    async (scenario) => {
      await f.setPolicy("PUBLISHED_SHIFTS");
      await f.addShift(periodId, {
        date: "2026-12-07",
        startTime: "15:00",
        endTime: "18:00",
        label: "Late desk",
        staffId: f.lena.id,
      });
      await f.publish(periodId);
      const bookingId = randomUUID();
      // Created while it fit; a later publication removes the covering shift.
      await prisma.booking.create({
        data: {
          id: bookingId,
          tenantId: f.tenantA,
          workspaceId: f.workspaceA,
          status: "CONFIRMED",
          startAt: at("2026-12-07T14:30:00Z"),
          endAt: at("2026-12-07T15:30:00Z"),
          bookedByName: "Synthetic customer",
          bookedByEmail: "customer@example.invalid",
          allocations: {
            create: {
              tenantId: f.tenantA,
              resourceId: f.resourceId,
              startAt: at("2026-12-07T14:30:00Z"),
              endAt: at("2026-12-07T15:30:00Z"),
            },
          },
        },
      });
      expect((await f.exceptions.list(periodId, f.ctx("viewer"))).items).toEqual([]);
      if (scenario === "archived staff") {
        await f.staffRepo.transaction(f.scope, (tx) =>
          f.staffRepo.save(
            f.scope,
            { ...f.lena, version: 2, archivedAt: f.clock.now().toISOString() },
            tx
          )
        );
        expect(await windows(f.resourceId)).toEqual([]);
      } else {
        const period = await f.periods.detail(periodId, f.ctx());
        const late = period.shifts.find((shift) => shift.label === "Late desk");
        await f.shifts.remove(periodId, late!.id, { version: period.version }, f.key(), f.ctx());
        // Draft removal alone changes nothing.
        expect((await f.exceptions.list(periodId, f.ctx("viewer"))).items).toEqual([]);
        await f.publish(periodId);
      }
      const result = await f.exceptions.list(periodId, f.ctx("viewer"));
      expect(result).toMatchObject({
        periodId,
        publishedVersion: scenario === "archived staff" ? 2 : 3,
        bookingConstraint: "PUBLISHED_SHIFTS",
        truncated: false,
      });
      expect(result.items).toEqual([
        {
          staffId: f.lena.id,
          staffDisplayName: "Lena",
          commitmentId: bookingId,
          kind: "booking",
          startAt: "2026-12-07T14:30:00.000Z",
          endAt: "2026-12-07T15:30:00.000Z",
        },
      ]);
      expect(JSON.stringify(result)).not.toContain("customer@example.invalid");
      expect(JSON.stringify(result)).not.toContain("Synthetic customer");
      const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
      expect(booking.status).toBe("CONFIRMED");
      expect(booking.cancelledAt).toBeNull();
      // New bookings in the removed slot are now rejected.
      await expect(assertBookable(f.resourceId, ...monday("15:00", "16:00"))).rejects.toThrow(
        "Booking:StaffUnavailable"
      );
    }
  );

  it("reports active holds on future roster dates even when they expire before the shift", async () => {
    const [startAt, endAt] = monday("14:30", "15:30");
    const hold = {
      tenantId: f.tenantA,
      workspaceId: f.workspaceA,
      resourceIds: [f.resourceId],
      startAt,
      endAt,
    };
    const active = await prisma.bookingHold.create({
      data: { ...hold, expiresAt: at("2026-12-05T10:30:00Z") },
    });
    await prisma.bookingHold.create({
      data: { ...hold, expiresAt: at("2026-12-05T09:30:00Z") },
    });
    await prisma.bookingHold.create({
      data: {
        ...hold,
        startAt: at("2026-12-06T14:30:00Z"),
        endAt: at("2026-12-06T15:30:00Z"),
        expiresAt: at("2026-12-05T10:30:00Z"),
      },
    });
    expect((await f.exceptions.list(periodId, f.ctx("viewer"))).items).toEqual([
      expect.objectContaining({ kind: "hold", commitmentId: active.id }),
    ]);
  });

  it("keeps a hold refused after a roster change active until its expiry so it can be retried", async () => {
    await f.setPolicy("PUBLISHED_SHIFTS");
    const bookings = new PrismaBookingRepoAdapter(prisma, f.bookingConstraint);
    const [startAt, endAt] = monday("09:00", "10:00");
    // Booking checks hold expiry against the real time, not the fixture clock.
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const hold = await prisma.bookingHold.create({
      data: {
        tenantId: f.tenantA,
        workspaceId: f.workspaceA,
        resourceIds: [f.resourceId],
        startAt,
        endAt,
        expiresAt,
      },
    });
    const confirm = () => {
      const bookingId = randomUUID();
      const created = new Date();
      const allocation = new BookingAllocation(
        randomUUID(),
        f.tenantA,
        bookingId,
        f.resourceId,
        "PRIMARY",
        startAt,
        endAt,
        created
      );
      return bookings.create(
        new BookingEntity(
          bookingId,
          f.tenantA,
          f.workspaceA,
          "CONFIRMED",
          startAt,
          endAt,
          null,
          null,
          null,
          "Synthetic customer",
          "customer@example.invalid",
          null,
          hold.id,
          null,
          null,
          null,
          created,
          created
        ),
        [allocation]
      );
    };
    const period = await f.periods.detail(periodId, f.ctx());
    await f.shifts.remove(
      periodId,
      period.shifts[0].id,
      { version: period.version },
      f.key(),
      f.ctx()
    );
    await f.publish(periodId);

    await expect(confirm()).rejects.toThrow("Booking:StaffUnavailable");
    expect(await prisma.bookingHold.findUniqueOrThrow({ where: { id: hold.id } })).toMatchObject({
      status: "ACTIVE",
      expiresAt,
      confirmedBookingId: null,
    });
    expect(await prisma.booking.count({ where: { holdId: hold.id } })).toBe(0);

    // Coverage returns before the hold expires: the same hold can now be confirmed.
    await f.addShift(periodId, {
      date: "2026-12-07",
      startTime: "09:00",
      endTime: "13:00",
      label: "Front desk",
      staffId: f.lena.id,
    });
    await f.publish(periodId);
    const booking = await confirm();
    expect(await prisma.bookingHold.findUniqueOrThrow({ where: { id: hold.id } })).toMatchObject({
      status: "CONFIRMED",
      confirmedBookingId: booking.id,
    });
  });

  it("labels exceptions with the version they were evaluated against during a publication", async () => {
    const [startAt, endAt] = monday("09:00", "10:00");
    await prisma.bookingHold.create({
      data: {
        tenantId: f.tenantA,
        workspaceId: f.workspaceA,
        resourceIds: [f.resourceId],
        startAt,
        endAt,
        expiresAt: at("2026-12-05T10:30:00Z"),
      },
    });
    const period = await f.periods.detail(periodId, f.ctx());
    await f.shifts.remove(
      periodId,
      period.shifts[0].id,
      { version: period.version },
      f.key(),
      f.ctx()
    );
    // Version 2, which no longer covers the hold, commits after the roster was read.
    const getSettings = f.settingsRepo.getSettings.bind(f.settingsRepo);
    vi.spyOn(f.settingsRepo, "getSettings").mockImplementationOnce(async (scope, tx) => {
      await f.publish(periodId);
      return getSettings(scope, tx);
    });
    expect(await f.exceptions.list(periodId, f.ctx("viewer"))).toMatchObject({
      publishedVersion: 1,
      items: [],
    });
    const latest = await f.exceptions.list(periodId, f.ctx("viewer"));
    expect(latest.publishedVersion).toBe(2);
    expect(latest.items).toHaveLength(1);
  });

  it("ignores the policy when Shifts is disabled for the tenant", async () => {
    await f.setPolicy("PUBLISHED_SHIFTS");
    await retryWriteConflict(() =>
      f.entitlementService.updateAppEnablement(f.tenantA, "shifts", false, f.users.manager)
    );
    try {
      // Without Shifts, Booking must not even depend on a readable Shifts settings record.
      const getSettings = vi
        .spyOn(f.settingsRepo, "getSettings")
        .mockRejectedValue(new Error("settings unavailable"));
      expect(
        await f.schedule.bookingWindows(f.scope, f.resourceId, ...monday("00:00", "23:00"))
      ).toBeNull();
      await expect(
        assertBookable(f.resourceId, ...monday("15:00", "16:00"))
      ).resolves.toBeUndefined();
      expect(getSettings).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      await retryWriteConflict(() =>
        f.entitlementService.updateAppEnablement(f.tenantA, "shifts", true, f.users.manager)
      );
    }
  });
});
