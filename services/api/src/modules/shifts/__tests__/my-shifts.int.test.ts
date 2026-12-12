import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "@corely/data";
import { MyShiftsViewSchema } from "@corely/contracts";
import { publicationFixture, type PublicationFixture } from "./publication-fixture";
import { shiftsTestDatabase, type ShiftsActor } from "./shifts-fixture";

const url = shiftsTestDatabase();

describe.skipIf(!url)("Shifts self-service and publication endpoints (PostgreSQL)", () => {
  let prisma: PrismaService;
  let f: PublicationFixture;
  let periodId: string;

  const get = (path: string, actor: ShiftsActor = "staff", workspaceId?: string) =>
    request(f.app.getHttpServer())
      .get(`/shifts${path}`)
      .set("Authorization", `Bearer ${actor}`)
      .set("x-workspace-id", workspaceId ?? (actor === "outsider" ? f.workspaceB : f.workspaceA));
  const patch = (path: string, body: object, actor: ShiftsActor = "manager") =>
    request(f.app.getHttpServer())
      .patch(`/shifts${path}`)
      .set("Authorization", `Bearer ${actor}`)
      .set("x-workspace-id", actor === "outsider" ? f.workspaceB : f.workspaceA)
      .set("Idempotency-Key", randomUUID())
      .send(body);

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    prisma = new PrismaService();
    await prisma.$connect();
    f = await publicationFixture(prisma);
    periodId = (await f.createPeriod()).id;
    for (const shift of [
      {
        date: "2026-12-07",
        startTime: "09:00",
        endTime: "13:00",
        label: "Front desk",
        staffId: f.lena.id,
        note: "Bring the keys",
      },
      {
        date: "2026-12-08",
        startTime: "22:00",
        endTime: "06:00",
        label: "Night cover",
        staffId: f.lena.id,
      },
      {
        date: "2026-12-08",
        startTime: "09:00",
        endTime: "17:00",
        label: "Ben's shift",
        staffId: f.ben.id,
        note: "Ben-only note",
      },
      { date: "2026-12-09", startTime: "09:00", endTime: "17:00", label: "Open shift" },
    ]) {
      await f.addShift(periodId, shift);
    }
    await f.publish(periodId);
    // Draft-only change after publication must stay invisible to staff.
    await f.addShift(periodId, {
      date: "2026-12-10",
      startTime: "09:00",
      endTime: "12:00",
      label: "Draft only",
      staffId: f.lena.id,
    });
  });

  afterAll(async () => {
    await f?.cleanup();
    await prisma?.$disconnect();
  });

  it("shows only the caller's own latest published shifts with freshness", async () => {
    const response = await get("/me?from=2026-12-07&to=2026-12-13").expect(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    const view = MyShiftsViewSchema.parse(response.body);
    expect(view).toMatchObject({ linked: true, from: "2026-12-07", to: "2026-12-13" });
    expect(view.evaluatedAt).toBe("2026-12-05T10:00:00.000Z");
    expect(view.periods).toHaveLength(1);
    const [period] = view.periods;
    expect(period).toMatchObject({
      periodId,
      name: "Week 50",
      publishedVersion: 1,
      previousVersion: null,
    });
    expect(period.shifts.map((shift) => [shift.label, shift.change])).toEqual([
      ["Front desk", "ADDED"],
      ["Night cover", "ADDED"],
    ]);
    expect(period.shifts[0].note).toBe("Bring the keys");
    const body = JSON.stringify(response.body);
    for (const hidden of [
      "Ben",
      f.ben.id,
      "Open shift",
      "Draft only",
      "staffId",
      f.users.manager,
    ]) {
      expect(body).not.toContain(hidden);
    }
  });

  it("marks changes and removals against the previous publication", async () => {
    const draft = await f.periods.detail(periodId, f.ctx());
    const front = draft.shifts.find((shift) => shift.label === "Front desk")!;
    const night = draft.shifts.find((shift) => shift.label === "Night cover")!;
    await f.shifts.update(
      periodId,
      front.id,
      {
        version: draft.version,
        shift: {
          date: front.date,
          startTime: "10:00",
          endTime: "14:00",
          label: front.label,
          staffId: f.lena.id,
        },
      },
      f.key(),
      f.ctx()
    );
    const next = await f.periods.detail(periodId, f.ctx());
    await f.shifts.remove(periodId, night.id, { version: next.version }, f.key(), f.ctx());
    await f.publish(periodId);
    const view = MyShiftsViewSchema.parse(
      (await get("/me?from=2026-12-07&to=2026-12-13").expect(200)).body
    );
    const [period] = view.periods;
    expect(period).toMatchObject({ publishedVersion: 2, previousVersion: 1 });
    expect(period.shifts.map((shift) => [shift.label, shift.startTime, shift.change])).toEqual([
      ["Front desk", "10:00", "CHANGED"],
      ["Draft only", "09:00", "ADDED"],
    ]);
    expect(period.removedShifts.map((shift) => shift.label)).toEqual(["Night cover"]);
    // Range filter by civil date.
    const narrow = MyShiftsViewSchema.parse(
      (await get("/me?from=2026-12-10&to=2026-12-10").expect(200)).body
    );
    expect(narrow.periods[0].shifts.map((shift) => shift.label)).toEqual(["Draft only"]);
  });

  it("rejects callers without shifts.self.read, other tenants and invalid ranges", async () => {
    await get("/me", "viewer").expect(403);
    await get("/me", "planner").expect(403);
    await get("/me", "outsider").expect(403);
    await get("/me?from=2026-12-07&to=2027-03-01").expect(400);
    await get("/me?from=2026-12-07&to=2026-12-01").expect(400);
    await get("/me?from=not-a-date").expect(400);
  });

  it("reports an unlinked account without exposing anyone else's schedule", async () => {
    const otherWorkspace = await get(
      "/me?from=2026-12-07&to=2026-12-13",
      "staff",
      f.workspaceA2
    ).expect(200);
    expect(otherWorkspace.body).toMatchObject({ linked: false, periods: [] });
  });

  it("restricts booking policy settings to publishers and audits changes", async () => {
    await get("/settings", "planner").expect(403);
    await get("/settings", "staff").expect(403);
    const current = (await get("/settings", "publisher").expect(200)).body;
    expect(current).toMatchObject({ version: 1, bookingConstraint: "NONE", updatedAt: null });
    await patch(
      "/settings",
      { version: 1, bookingConstraint: "PUBLISHED_SHIFTS" },
      "planner"
    ).expect(403);
    await patch("/settings", { version: 1, bookingConstraint: "ALWAYS" }, "publisher").expect(400);
    const updated = await patch(
      "/settings",
      { version: 1, bookingConstraint: "PUBLISHED_SHIFTS" },
      "publisher"
    ).expect(200);
    expect(updated.body).toMatchObject({
      version: 2,
      bookingConstraint: "PUBLISHED_SHIFTS",
      updatedByUserId: f.users.publisher,
    });
    await patch("/settings", { version: 1, bookingConstraint: "NONE" }, "publisher").expect(409);
    await get("/settings", "outsider")
      .expect(200)
      .expect(({ body }) => {
        expect(body.bookingConstraint).toBe("NONE");
      });
  });

  it("serves previews to publishers and booking exceptions to roster readers only", async () => {
    await get(`/periods/${periodId}/publish-preview`, "viewer").expect(403);
    const preview = await get(`/periods/${periodId}/publish-preview`, "publisher").expect(200);
    expect(preview.body).toMatchObject({ periodId, nextVersion: 3, hasUnpublishedChanges: false });
    await get(`/periods/${periodId}/booking-exceptions`, "staff").expect(403);
    await get(`/periods/${periodId}/booking-exceptions`, "outsider").expect(404);
    const exceptions = await get(`/periods/${periodId}/booking-exceptions`, "viewer").expect(200);
    expect(exceptions.body).toMatchObject({
      periodId,
      publishedVersion: 2,
      items: [],
      truncated: false,
    });
  });
});
