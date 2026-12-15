import { randomUUID } from "node:crypto";
import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { PrismaExtKvAdapter, PrismaUnitOfWork } from "@corely/data";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import {
  absenceTestFixture,
  absenceTestsEnabled,
} from "../../people/__tests__/staff-absence-fixture";
import { OpenBukStudioUseCase } from "../application/use-cases/openbuk-studio.usecase";
import { OpenBukAppointmentChangeUseCase } from "../application/use-cases/openbuk-appointment-change.usecase";
import { OpenBukAgendaCommandsUseCase } from "../application/use-cases/openbuk-agenda-commands.usecase";
import { CancelBookingUseCase } from "../application/use-cases/cancel-booking.usecase";
import { RescheduleBookingUseCase } from "../application/use-cases/reschedule-booking.usecase";
import { BookingStaffWindows } from "../infrastructure/adapters/booking-staff-windows";
import { BookingStaffConstraintAdapter } from "../infrastructure/adapters/booking-staff-constraint.adapter";
import { PrismaBookingRepoAdapter } from "../infrastructure/adapters/prisma-booking-repo.adapter";
import { PrismaOpenBukRepositoryAdapter } from "../infrastructure/adapters/prisma-openbuk-repository.adapter";
import { studioFixture } from "./openbuk-fixtures";

describe.skipIf(!absenceTestsEnabled)("Studio absence decisions", () => {
  const fixture = absenceTestFixture();
  async function prepare(bufferAfterMinutes = 0, minimumNoticeMinutes = 0) {
    const { f, prisma, staffId, create, fields } = fixture.current;
    const uow = new PrismaUnitOfWork(prisma);
    const repo = new PrismaOpenBukRepositoryAdapter(prisma, new PrismaExtKvAdapter(prisma));
    const bookings = new PrismaBookingRepoAdapter(
      prisma,
      new BookingStaffConstraintAdapter(prisma, f.constraint)
    );
    const manager = f.ctx;
    const authorize = {
      execute: async (input: {
        workspaceId: string;
        tenantId: string;
        userId: string;
        manage?: boolean;
      }) => {
        if (
          !input.manage ||
          input.workspaceId !== f.workspaceA ||
          input.tenantId !== f.tenantA ||
          input.userId !== manager.userId
        )
          throw new ForbiddenException();
        return { slug: "test-studio", name: "Studio" };
      },
    };
    const clock = { now: () => fixture.current.now };
    const app = new OpenBukStudioUseCase(
      repo,
      uow,
      f.audit,
      f.outbox,
      clock,
      authorize,
      { publish: async () => {}, requirePublicBooking: async () => {} },
      new BookingStaffWindows(f.constraint)
    );
    const changes = new OpenBukAppointmentChangeUseCase(
      bookings,
      repo,
      app,
      authorize,
      clock,
      [],
      new RescheduleBookingUseCase(
        bookings,
        f.audit,
        f.outbox,
        { newId: randomUUID },
        clock,
        uow,
        []
      )
    );
    const commands = new OpenBukAgendaCommandsUseCase(
      authorize,
      changes,
      new CancelBookingUseCase(bookings, f.audit, f.outbox, uow),
      bookings,
      new PrismaIdempotencyStorageAdapter(prisma),
      uow
    );
    const {
      serviceId: _service,
      staffId: _staff,
      slug: _slug,
      ...setup
    } = studioFixture({ bufferAfterMinutes, minimumNoticeMinutes });
    const { studio } = await app.configure(setup, manager);
    const substitute = randomUUID();
    const { team } = await app.saveTeam(
      {
        revision: null,
        updateId: randomUUID(),
        staff: [
          { id: studio.staffId, staffName: studio.staffName, active: true },
          { id: substitute, staffName: "Sofia", active: true, create: true },
          { id: randomUUID(), staffName: "Other service", active: true, create: true },
        ],
        services: [
          {
            id: studio.serviceId,
            serviceName: studio.serviceName,
            active: true,
            staffIds: [studio.staffId, substitute],
            durationMinutes: 45,
            priceCents: 3500,
            bufferBeforeMinutes: 0,
            bufferAfterMinutes,
          },
        ],
      },
      manager
    );
    const profile = await f.usecase.managementDetail(staffId, manager);
    await f.usecase.command(
      "update",
      staffId,
      { displayName: profile.displayName, resourceId: studio.staffId, version: profile.version },
      randomUUID(),
      manager
    );
    const day = "2026-11-09";
    const book = (hour: string, resource = studio.staffId) =>
      app.bookForStudio(
        {
          serviceId: studio.serviceId,
          staffId: resource,
          startAt: day + "T" + hour + ":00.000Z",
          customer: { name: "Test guest", email: "sample@example.test" },
        },
        randomUUID(),
        manager
      );
    await book("08:00");
    await book("09:00");
    await book("10:00");
    const absence = await create(fields(day + "T08:45:00Z", day + "T11:00:00Z"));
    const agenda = async () =>
      (await app.agenda({ day, span: "day" }, manager)).days[0].appointments;
    const rows = await agenda();
    expect(rows.map((item) => Boolean(item.absenceVersion))).toEqual([false, true, true]);
    expect(rows.every((item) => item.status === "CONFIRMED")).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("synthetic-private");
    const reviews = rows.slice(1).map((item) => ({
      bookingId: item.id,
      version: item.version!,
      absenceVersion: item.absenceVersion!,
    }));
    const withdraw = () =>
      f.absenceUseCase.command(
        "cancel",
        staffId,
        absence.id,
        { version: 1 },
        randomUUID(),
        manager
      );
    const changeTeam = (
      change: "archive original" | "unassign original" | "archive substitute" | "archive service"
    ) =>
      app.saveTeam(
        {
          revision: team.revision,
          updateId: randomUUID(),
          staff: team.staff.map(({ id, staffName }) => ({
            id,
            staffName,
            active:
              !(change === "archive original" && id === studio.staffId) &&
              !(change === "archive substitute" && id === substitute),
          })),
          services: team.services.map(({ futureCommitments: _, ...service }) => ({
            ...service,
            active: change !== "archive service",
            staffIds: change === "unassign original" ? [substitute] : service.staffIds,
          })),
        },
        manager
      );
    return {
      commands,
      changes,
      agenda,
      manager,
      reviews,
      book,
      withdraw,
      substitute,
      prisma,
      f,
      changeTeam,
    };
  }
  it.each(["archive original", "unassign original"] as const)(
    "keeps the existing assignment available for cover after a roster change (%s)",
    async (change) => {
      const { commands, changes, manager, reviews, changeTeam, substitute } = await prepare();
      await changeTeam(change);
      const [cover] = await changes.coverage(reviews[0], manager);
      expect(cover.current.resourceName).toBe("Anna");
      expect(cover.replacement.resourceId).toBe(substitute);
      const saved = await commands.move(cover, randomUUID(), manager);
      expect(saved.appointment.resourceId).toBe(substitute);
    }
  );
  it.each(["archive substitute", "archive service"] as const)(
    "rechecks substitute eligibility at confirmation (%s)",
    async (change) => {
      const { commands, changes, manager, reviews, changeTeam } = await prepare();
      const [cover] = await changes.coverage(reviews[0], manager);
      await changeTeam(change);
      expect(await changes.coverage(reviews[0], manager)).toEqual([]);
      await expect(commands.move(cover, randomUUID(), manager)).rejects.toThrow("ReviewStale");
    }
  );
  it("waives minimum notice only for cover at the original time", async () => {
    const { commands, changes, manager, reviews, book, substitute } = await prepare(0, 60);
    fixture.setClock(new Date("2026-11-09T08:30:00Z"));
    await expect(book("09:00", substitute)).rejects.toThrow("SlotUnavailable");
    const [cover] = await changes.coverage(reviews[0], manager);
    expect(cover.replacement.resourceId).toBe(substitute);
    await commands.move(cover, randomUUID(), manager);
    await expect(
      changes.preview({ bookingId: reviews[0].bookingId, startAt: "2026-11-09T08:45:00Z" }, manager)
    ).rejects.toThrow("SlotUnavailable");
  });
  it("replays an authorized cancellation without repeating effects", async () => {
    const { commands, manager, reviews, withdraw, prisma, f } = await prepare();
    const saved = await commands.cancel(reviews[0], manager);
    await withdraw();
    await expect(commands.cancel(reviews[0], { ...manager, userId: randomUUID() })).rejects.toThrow(
      ForbiddenException
    );
    expect(await commands.cancel(reviews[0], manager)).toEqual(saved);
    expect(
      await prisma.auditLog.count({ where: { tenantId: f.tenantA, action: "booking.cancelled" } })
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: f.tenantA, eventType: "booking.cancelled" },
      })
    ).toBe(1);
  });
  it("allows cancellation after the start while checking the reviewed versions", async () => {
    const { commands, changes, manager, reviews } = await prepare();
    fixture.setClock(new Date("2026-11-09T09:01:00Z"));
    await expect(changes.coverage(reviews[0], manager)).rejects.toThrow("ReplacementUnsupported");
    await expect(
      commands.cancel({ ...reviews[0], version: "2026-10-01T00:00:00.000Z" }, manager)
    ).rejects.toThrow("ReviewStale");
    await expect(
      commands.cancel({ ...reviews[0], absenceVersion: "0".repeat(64) }, manager)
    ).rejects.toThrow("ReviewStale");
    expect(await commands.cancel(reviews[0], manager)).toEqual({
      bookingId: reviews[0].bookingId,
      status: "CANCELLED",
    });
  });
  it("preserves confirmed bookings, previews qualified cover and applies it once", async () => {
    const { commands, changes, agenda, manager, reviews, book, substitute, prisma, f } =
      await prepare();
    await expect(book("10:15")).rejects.toThrow("SlotUnavailable");
    for (const ctx of [
      { ...manager, userId: randomUUID() },
      { ...manager, workspaceId: f.workspaceA2 },
    ]) {
      await expect(changes.coverage(reviews[0], ctx)).rejects.toThrow(ForbiddenException);
    }
    const options = await changes.coverage(reviews[0], manager);
    expect(options.map((option) => option.replacement.resourceId)).toEqual([substitute]);
    const [preview] = options;
    await expect(
      commands.move({ ...preview, absenceVersion: undefined }, randomUUID(), manager)
    ).rejects.toThrow("ReviewStale");
    await expect(
      commands.move({ ...preview, version: "2026-10-01T00:00:00.000Z" }, randomUUID(), manager)
    ).rejects.toThrow("ReviewStale");
    await expect(
      commands.move(preview, randomUUID(), { ...manager, userId: randomUUID() })
    ).rejects.toThrow(ForbiddenException);
    expect(preview.current.startAt).toEqual(preview.replacement.startAt);
    expect((await agenda())[1].staffName).toEqual("Anna");
    const key = randomUUID();
    const saved = await commands.move(preview, key, manager);
    expect(await commands.move(preview, key, manager)).toEqual(saved);
    const rows = await agenda();
    expect(rows[1]).toMatchObject({
      id: reviews[0].bookingId,
      staffId: substitute,
      staffName: "Sofia",
      startAt: preview.current.startAt,
      status: "CONFIRMED",
    });
    expect(rows[1].absenceVersion).toBeUndefined();
    expect(rows[2].absenceVersion).toBeTruthy();
    expect(
      await prisma.bookingAllocation.count({ where: { bookingId: reviews[0].bookingId } })
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: f.tenantA, eventType: "booking.rescheduled" },
      })
    ).toBe(1);
  });
  it("requires the whole buffered interval to be free and rechecks under lock", async () => {
    const { changes, commands, manager, reviews, substitute, prisma, f, agenda } =
      await prepare(15);
    const [option] = await changes.coverage(reviews[0], manager);
    expect(option.replacement.resourceId).toBe(substitute);
    const hold = await prisma.bookingHold.create({
      data: {
        tenantId: f.tenantA,
        workspaceId: f.workspaceA,
        resourceIds: [substitute],
        startAt: new Date("2026-11-09T09:50:00Z"),
        endAt: new Date("2026-11-09T10:00:00Z"),
        expiresAt: new Date("2099-11-09T11:00:00Z"),
        status: "ACTIVE",
      },
    });
    expect(await changes.coverage(reviews[0], manager)).toEqual([]);
    await expect(commands.move(option, randomUUID(), manager)).rejects.toThrow("SlotUnavailable");
    expect((await agenda())[1].staffName).toEqual("Anna");
    await prisma.bookingHold.delete({ where: { id: hold.id } });
  });

  it("rejects a competing reservation and stale decisions after absence withdrawal", async () => {
    const { commands, changes, agenda, manager, reviews, book, withdraw, substitute } =
      await prepare();
    const [cover] = await changes.coverage(reviews[0], manager);
    await book("09:00", substitute);
    await expect(commands.move(cover, randomUUID(), manager)).rejects.toThrow("SlotUnavailable");
    expect(await changes.coverage(reviews[0], manager)).toEqual([]);
    const [other] = await changes.coverage(reviews[1], manager);
    const move = await changes.preview(
      {
        bookingId: reviews[1].bookingId,
        startAt: "2026-11-09T12:00:00Z",
        absenceVersion: reviews[1].absenceVersion,
      },
      manager
    );
    await withdraw();
    await expect(commands.move(other, randomUUID(), manager)).rejects.toThrow("ReviewStale");
    await expect(commands.move(move, randomUUID(), manager)).rejects.toThrow("ReviewStale");
    await expect(commands.cancel(reviews[1], manager)).rejects.toThrow("ReviewStale");
    expect(
      (await agenda()).every((item) => item.status === "CONFIRMED" && !item.absenceVersion)
    ).toBe(true);
  });
  it("resolves one appointment at a time by reviewed move or explicit cancellation", async () => {
    const { commands, changes, agenda, manager, reviews } = await prepare();
    const move = await changes.preview(
      {
        bookingId: reviews[0].bookingId,
        startAt: "2026-11-09T12:00:00Z",
        absenceVersion: reviews[0].absenceVersion,
      },
      manager
    );
    await commands.move(move, randomUUID(), manager);
    expect((await agenda()).filter((item) => item.absenceVersion).map((item) => item.id)).toEqual([
      reviews[1].bookingId,
    ]);
    await commands.cancel(reviews[1], manager);
    const rows = await agenda();
    expect(rows.filter((item) => item.status === "CANCELLED").map((item) => item.id)).toEqual([
      reviews[1].bookingId,
    ]);
    expect(rows.some((item) => item.absenceVersion)).toBe(false);
  });
});
