import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { publicationFixture, type PublicationFixture } from "./publication-fixture";
import { retryWriteConflict, shiftsTestDatabase } from "./shifts-fixture";

const url = shiftsTestDatabase();

describe.skipIf(!url)("Shifts publication notifications (PostgreSQL)", () => {
  let prisma: PrismaService;
  let f: PublicationFixture;

  const notificationsFor = (userId: string) =>
    prisma.notification.findMany({
      where: { tenantId: f.tenantA, recipients: { some: { userId } } },
      orderBy: { createdAt: "asc" },
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    prisma = new PrismaService();
    await prisma.$connect();
    f = await publicationFixture(prisma);
  });

  afterAll(async () => {
    await f?.cleanup();
    await prisma?.$disconnect();
  });

  it("stores the change summary and affected staff on each publication and event", async () => {
    const period = await f.createPeriod("Summary week");
    await f.addShift(period.id, {
      date: "2026-12-07",
      startTime: "09:00",
      endTime: "17:00",
      label: "Desk",
      staffId: f.lena.id,
    });
    await f.addShift(period.id, {
      date: "2026-12-08",
      startTime: "09:00",
      endTime: "17:00",
      label: "Desk",
    });
    const preview = await f.preview.preview(period.id, f.ctx("publisher"));
    expect(preview).toMatchObject({ nextVersion: 1, hasUnpublishedChanges: true });
    expect(preview.changeSummary.totals).toEqual({ added: 2, removed: 0, changed: 0 });
    await f.publish(period.id);
    const v1 = await f.publications.detail(period.id, "1", f.ctx());
    expect(v1.changeSummary).toEqual(preview.changeSummary);
    const events = (await f.publishedEvents()).filter((event) => event.periodId === period.id);
    expect(events).toEqual([
      expect.objectContaining({ version: 1, affectedStaffIds: [f.lena.id] }),
    ]);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: f.tenantA, action: "shifts.roster.published", entityId: period.id },
    });
    expect(JSON.parse(audit?.details ?? "{}")).toMatchObject({
      version: 1,
      previousVersion: null,
      affectedStaffCount: 1,
    });
    // Moving the open shift to Ben changes Ben and the open shifts only.
    const draft = await f.periods.detail(period.id, f.ctx());
    const open = draft.shifts.find((shift) => shift.staffId === null)!;
    await f.shifts.update(
      period.id,
      open.id,
      {
        version: draft.version,
        shift: {
          date: open.date,
          startTime: open.startTime,
          endTime: open.endTime,
          label: open.label,
          staffId: f.ben.id,
        },
      },
      f.key(),
      f.ctx()
    );
    await f.publish(period.id);
    const v2 = await f.publications.detail(period.id, "2", f.ctx());
    expect(v2.changeSummary).toMatchObject({
      previousVersion: 1,
      staff: [{ staffId: f.ben.id, added: [open.id], removed: [], changed: [] }],
      openShifts: { added: [], removed: [open.id], changed: [] },
    });
    expect((await f.publishedEvents()).at(-1)).toMatchObject({
      version: 2,
      affectedStaffIds: [f.ben.id],
    });
  });

  it("notifies once per version and staff, skips stale or replayed events and converges on the latest", async () => {
    const period = await f.createPeriod("Ordering week");
    const payload = (version: number) => ({
      workspaceId: f.workspaceA,
      periodId: period.id,
      version,
    });
    await f.addShift(period.id, {
      date: "2026-12-09",
      startTime: "08:00",
      endTime: "12:00",
      label: "Opening",
      staffId: f.lena.id,
    });
    await f.publish(period.id); // v1: Lena added
    const draft = await f.periods.detail(period.id, f.ctx());
    await f.shifts.update(
      period.id,
      draft.shifts[0].id,
      {
        version: draft.version,
        shift: {
          date: "2026-12-09",
          startTime: "10:00",
          endTime: "14:00",
          label: "Opening",
          staffId: f.lena.id,
        },
      },
      f.key(),
      f.ctx()
    );
    await f.publish(period.id); // v2: Lena changed
    await f.addShift(period.id, {
      date: "2026-12-10",
      startTime: "08:00",
      endTime: "12:00",
      label: "Spare",
    });
    await f.publish(period.id); // v3: only an open shift added

    // Out of order: the latest event arrives first and is delivered against "nothing delivered".
    expect(await f.deliver(payload(3))).toEqual({
      action: "delivered",
      version: 3,
      notified: [f.lena.id],
    });
    expect(await f.deliver(payload(1))).toEqual({ action: "skip", reason: "superseded" });
    expect(await f.deliver(payload(2))).toEqual({ action: "skip", reason: "superseded" });
    expect(await f.deliver(payload(3))).toEqual({ action: "skip", reason: "delivered" });
    // Concurrent replays of the same event serialize on the Shifts lock.
    await Promise.all([f.deliver(payload(3)), f.deliver(payload(3))]);
    const lena = (await notificationsFor(f.users.staff)).filter(
      (row) => (row.data as { periodId?: string }).periodId === period.id
    );
    expect(lena).toHaveLength(1);
    expect(lena[0]).toMatchObject({
      type: "shifts.roster.published",
      dedupeKey: `shifts.roster.published:${period.id}:3:${f.lena.id}`,
      data: { periodId: period.id, version: 3, added: 1, changed: 0, removed: 0 },
    });
    expect(JSON.stringify(lena[0])).not.toContain("Ben");

    // v4 reassigns Lena's shift to Ben. Ben's account lacks shifts.self.read, so only Lena is told.
    const v3 = await f.periods.detail(period.id, f.ctx());
    const opening = v3.shifts.find((shift) => shift.label === "Opening")!;
    await f.shifts.update(
      period.id,
      opening.id,
      {
        version: v3.version,
        shift: {
          date: opening.date,
          startTime: opening.startTime,
          endTime: opening.endTime,
          label: "Opening",
          staffId: f.ben.id,
        },
      },
      f.key(),
      f.ctx()
    );
    await f.publish(period.id);
    expect(await f.deliver(payload(4))).toEqual({
      action: "delivered",
      version: 4,
      notified: [f.lena.id],
    });
    expect(await notificationsFor(f.users.viewer)).toEqual([]);
    const latest = await prisma.notification.findFirstOrThrow({
      where: {
        tenantId: f.tenantA,
        dedupeKey: `shifts.roster.published:${period.id}:4:${f.lena.id}`,
      },
    });
    expect(latest.data).toMatchObject({ added: 0, changed: 0, removed: 1 });
  });

  it("honors the staff member's notification choice", async () => {
    const prefs = await f.settings.myPreferences(f.ctx("staff"));
    expect(prefs).toMatchObject({ version: 1, publicationNotifications: true });
    await f.settings.updateMyPreferences(
      { version: prefs.version, publicationNotifications: false },
      f.key(),
      f.ctx("staff")
    );
    const period = await f.createPeriod("Quiet week");
    await f.addShift(period.id, {
      date: "2026-12-11",
      startTime: "08:00",
      endTime: "12:00",
      label: "Desk",
      staffId: f.lena.id,
    });
    await f.publish(period.id);
    expect(await f.deliver({ workspaceId: f.workspaceA, periodId: period.id, version: 1 })).toEqual(
      {
        action: "delivered",
        version: 1,
        notified: [],
      }
    );
    await expect(
      f.settings.updateMyPreferences(
        { version: 1, publicationNotifications: true },
        f.key(),
        f.ctx("staff")
      )
    ).rejects.toMatchObject({ status: 409 });
    await expect(f.settings.myPreferences(f.ctx("viewer"))).rejects.toMatchObject({ status: 403 });
  });

  it("reports changes withheld while Shifts was disabled with the next publication", async () => {
    await prisma.$transaction((client) =>
      f.settingsRepo.savePreferences(
        f.scope,
        f.users.staff,
        {
          version: 9,
          publicationNotifications: true,
          updatedAt: f.clock.now().toISOString(),
        },
        client as unknown as TransactionContext
      )
    );
    const period = await f.createPeriod("Disabled week");
    const event = (version: number) => ({
      workspaceId: f.workspaceA,
      periodId: period.id,
      version,
    });
    await f.addShift(period.id, {
      date: "2026-12-11",
      startTime: "13:00",
      endTime: "15:00",
      label: "Withheld",
      staffId: f.lena.id,
    });
    await f.publish(period.id);
    const enable = (enabled: boolean) =>
      retryWriteConflict(() =>
        f.entitlementService.updateAppEnablement(f.tenantA, "shifts", enabled, f.users.manager)
      );
    await enable(false);
    try {
      expect(await f.deliver(event(1))).toEqual({ action: "skip", reason: "app-disabled" });
    } finally {
      await enable(true);
    }
    // Version 2 changes only an open shift, yet Lena still learns about version 1.
    await f.addShift(period.id, {
      date: "2026-12-11",
      startTime: "16:00",
      endTime: "18:00",
      label: "Spare",
    });
    await f.publish(period.id);
    expect(await f.deliver(event(2))).toEqual({
      action: "delivered",
      version: 2,
      notified: [f.lena.id],
    });
  });

  it("delivers nothing for archived periods", async () => {
    const period = await f.createPeriod("Archived week");
    await f.addShift(period.id, {
      date: "2026-12-12",
      startTime: "08:00",
      endTime: "12:00",
      label: "Desk",
      staffId: f.lena.id,
    });
    const published = await f.publish(period.id);
    await f.periods.archive(period.id, { version: published.version }, f.key(), f.ctx());
    expect(await f.deliver({ workspaceId: f.workspaceA, periodId: period.id, version: 1 })).toEqual(
      {
        action: "skip",
        reason: "archived",
      }
    );
  });
});
