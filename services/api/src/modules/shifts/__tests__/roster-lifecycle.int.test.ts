import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { PrismaService } from "@corely/data";
import { publicationKey } from "../infrastructure/ext-shifts-repository.adapter";
import { shiftsTestDatabase, type ShiftsFixture } from "./shifts-fixture";
import { useShiftsHttpHarness } from "./shifts-http-harness";

const url = shiftsTestDatabase();

describe.skipIf(!url)(
  "Shifts roster model against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    const h = useShiftsHttpHarness(url);
    const { http, send, createPeriod, shift } = h;
    let prisma: PrismaService;
    let f: ShiftsFixture;
    beforeAll(() => {
      prisma = h.prisma;
      f = h.f;
    });

    it("runs the draft → publish → edit → republish → archive lifecycle with history", async () => {
      let period = await createPeriod();
      expect(period).toMatchObject({
        status: "DRAFT",
        version: 1,
        publishedVersion: null,
        access: { canManage: true, canPublish: true },
      });
      let response = await send("post", `/periods/${period.id}/shifts`, {
        body: { version: 1, shift: shift({ staffId: f.anna.id }) },
      });
      expect(response.status).toBe(201);
      response = await send("post", `/periods/${period.id}/shifts`, {
        body: {
          version: 2,
          shift: shift({ date: "2026-12-13", startTime: "22:00", endTime: "06:00" }),
        },
      });
      period = response.body;
      expect(response.body.shifts).toHaveLength(2);
      const overnight = response.body.shifts[1];
      expect(overnight).toMatchObject({
        startsAt: "2026-12-13T21:00:00.000Z",
        endsAt: "2026-12-14T05:00:00.000Z",
        staffId: null,
      });

      response = await send("post", `/periods/${period.id}/publish`, { body: { version: 3 } });
      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        status: "PUBLISHED",
        publishedVersion: 1,
        hasUnpublishedChanges: false,
        version: 4,
      });
      const event = await prisma.outboxEvent.findFirstOrThrow({
        where: { tenantId: f.tenantA, eventType: "shifts.roster.published" },
      });
      expect(JSON.parse(event.payloadJson)).toEqual({
        workspaceId: f.workspaceA,
        periodId: period.id,
        version: 1,
        // SHIFT-03 adds the staff whose own shifts changed (additive, passthrough payload).
        affectedStaffIds: expect.any(Array),
      });
      expect(
        (await send("post", `/periods/${period.id}/publish`, { body: { version: 4 } })).status
      ).toBe(409);

      response = await send("patch", `/periods/${period.id}/shifts/${overnight.id}`, {
        body: { version: 4, shift: shift({ date: "2026-12-12", staffId: f.ben.id }) },
      });
      expect(response.status).toBe(200);
      expect(response.body.hasUnpublishedChanges).toBe(true);
      response = await send("post", `/periods/${period.id}/publish`, { body: { version: 5 } });
      expect(response.body.publishedVersion).toBe(2);

      const history = await send("get", `/periods/${period.id}/publications`);
      expect(history.body.items.map((item: { version: number }) => item.version)).toEqual([2, 1]);
      const first = await send("get", `/periods/${period.id}/publications/1`);
      expect(first.body.shifts.find((s: { id: string }) => s.id === overnight.id)).toMatchObject({
        date: "2026-12-13",
        staffId: null,
      });
      expect((await send("get", `/periods/${period.id}/publications/9`)).status).toBe(404);

      response = await send("patch", `/periods/${period.id}`, {
        body: { version: 6, name: "Week 50 (final)" },
      });
      expect(response.body).toMatchObject({
        name: "Week 50 (final)",
        hasUnpublishedChanges: false,
      });
      response = await send("post", `/periods/${period.id}/archive`, { body: { version: 7 } });
      expect(response.body).toMatchObject({ status: "ARCHIVED", publishedVersion: 2 });
      expect(
        (
          await send("post", `/periods/${period.id}/shifts`, {
            body: { version: 8, shift: shift() },
          })
        ).status
      ).toBe(409);
      expect(
        (await send("post", `/periods/${period.id}/publish`, { body: { version: 8 } })).status
      ).toBe(409);
      expect((await send("get", `/periods/${period.id}/publications/1`)).status).toBe(200);

      const audit = await prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, entityId: period.id },
        orderBy: { createdAt: "asc" },
      });
      expect(new Set(audit.map((row) => row.action))).toEqual(
        new Set([
          "shifts.period.created",
          "shifts.shift.changed",
          "shifts.roster.published",
          "shifts.period.renamed",
          "shifts.period.archived",
        ])
      );
      const list = await send("get", "/periods?status=ALL");
      expect(list.body.items.find((item: { id: string }) => item.id === period.id)).toMatchObject({
        status: "ARCHIVED",
        shiftCount: 2,
      });
      expect(
        (await send("get", "/periods")).body.items.some(
          (item: { id: string }) => item.id === period.id
        )
      ).toBe(false);
    });

    it("keeps publication rows insert-only and immutable", async () => {
      const period = await createPeriod();
      await send("post", `/periods/${period.id}/publish`, { body: { version: 1 } });
      const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
      const original = await f.repo.getPublication(scope, period.id, 1);
      await expect(
        f.repo.transaction(scope, (tx) =>
          f.repo.insertPublication(scope, { ...original!, shifts: [] }, tx)
        )
      ).rejects.toThrow();
      const row = await prisma.extKv.findFirstOrThrow({
        where: { tenantId: f.tenantA, moduleId: "shifts", key: publicationKey(period.id, 1) },
      });
      expect(row.value).toEqual(original);
    });

    it("rolls back state, publication, audit and replay when the outbox write fails", async () => {
      const period = await createPeriod();
      const key = randomUUID();
      h.failNextPublishOutbox();
      expect(
        (await send("post", `/periods/${period.id}/publish`, { body: { version: 1 }, key })).status
      ).toBe(500);
      const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
      expect(await f.repo.getPublication(scope, period.id, 1)).toBeNull();
      expect((await f.repo.getPeriod(scope, period.id))?.status).toBe("DRAFT");
      const publishedAudits = () =>
        prisma.auditLog.count({
          where: { tenantId: f.tenantA, entityId: period.id, action: "shifts.roster.published" },
        });
      expect(await publishedAudits()).toBe(0);
      const retry = await send("post", `/periods/${period.id}/publish`, {
        body: { version: 1 },
        key,
      });
      expect(retry.status).toBe(201);
      expect(retry.body.publishedVersion).toBe(1);
      expect(await publishedAudits()).toBe(1);
    });

    it("validates intervals, period bounds and DST against the period timezone", async () => {
      const period = await createPeriod({ startDate: "2026-03-23", endDate: "2026-03-29" });
      const add = (body: object) =>
        send("post", `/periods/${period.id}/shifts`, { body: { version: 1, shift: shift(body) } });
      expect((await add({ date: "2026-03-29", startTime: "02:30", endTime: "08:00" })).status).toBe(
        400
      );
      expect((await add({ date: "2026-03-30" })).status).toBe(400);
      expect((await add({ date: "2026-02-30" })).status).toBe(400);
      const night = await add({ date: "2026-03-28", startTime: "22:00", endTime: "06:00" });
      expect(night.status).toBe(201);
      expect(night.body.shifts[0]).toMatchObject({
        startsAt: "2026-03-28T21:00:00.000Z",
        endsAt: "2026-03-29T04:00:00.000Z",
      });
      expect(
        (
          await send("post", "/periods", {
            body: {
              name: "Too long",
              timezone: "Europe/Berlin",
              startDate: "2026-12-01",
              endDate: "2027-01-01",
            },
          })
        ).status
      ).toBe(400);
      expect(
        (
          await send("post", "/periods", {
            body: {
              name: "Bad tz",
              timezone: "Europe/Atlantis",
              startDate: "2026-12-01",
              endDate: "2026-12-02",
            },
          })
        ).status
      ).toBe(400);
    });

    it("rejects unknown, cross-workspace and archived staff and revalidates on publish", async () => {
      const period = await createPeriod();
      const add = (staffId: string, version = 1) =>
        send("post", `/periods/${period.id}/shifts`, {
          body: { version, shift: shift({ staffId }) },
        });
      for (const staffId of [randomUUID(), f.foreignStaff.id, f.archivedStaff.id]) {
        const response = await add(staffId);
        expect(response.status).toBe(400);
      }
      const assigned = await add(f.ben.id);
      expect(assigned.status).toBe(201);
      // Ben is archived in People after assignment; the roster can no longer be published.
      const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
      await f.staffRepo.transaction(scope, (tx) =>
        f.staffRepo.save(
          scope,
          { ...f.ben, archivedAt: "2026-12-04T10:00:00.000Z", version: 2 },
          tx
        )
      );
      try {
        const publish = await send("post", `/periods/${period.id}/publish`, {
          body: { version: 2 },
        });
        expect(publish.status).toBe(400);
        expect(await f.repo.getPublication(scope, period.id, 1)).toBeNull();
        const options = await send("get", "/staff");
        expect(options.body.items).toEqual(
          expect.arrayContaining([
            { id: f.anna.id, displayName: "Anna", archived: false },
            { id: f.ben.id, displayName: "Ben", archived: true },
          ])
        );
        expect(JSON.stringify(options.body)).not.toContain(f.foreignStaff.id);
      } finally {
        await f.staffRepo.transaction(scope, (tx) => f.staffRepo.save(scope, f.ben, tx));
      }
    });

    it("replays idempotent commands and rejects key reuse and stale versions", async () => {
      const key = randomUUID();
      const body = {
        name: "Replay",
        timezone: "Europe/Berlin",
        startDate: "2026-12-14",
        endDate: "2026-12-20",
      };
      const first = await send("post", "/periods", { body, key });
      const again = await send("post", "/periods", { body, key });
      expect(again.status).toBe(201);
      expect(again.body.id).toBe(first.body.id);
      const reused = await send("post", "/periods", { body: { ...body, name: "Different" }, key });
      expect(reused.status).toBe(409);
      const periods = (await send("get", "/periods?status=ALL&pageSize=100")).body.items.filter(
        (item: { name: string }) => item.name === "Replay"
      );
      expect(periods).toHaveLength(1);

      const shiftKey = randomUUID();
      const added = await send("post", `/periods/${first.body.id}/shifts`, {
        body: { version: 1, shift: shift({ date: "2026-12-14" }) },
        key: shiftKey,
      });
      const replayed = await send("post", `/periods/${first.body.id}/shifts`, {
        body: { version: 1, shift: shift({ date: "2026-12-14" }) },
        key: shiftKey,
      });
      expect(replayed.status).toBe(201);
      expect(replayed.body.shifts).toHaveLength(1);
      expect(replayed.body.shifts[0].id).toBe(added.body.shifts[0].id);

      const stale = await send("post", `/periods/${first.body.id}/shifts`, {
        body: { version: 1, shift: shift({ date: "2026-12-15" }) },
      });
      expect(stale.status).toBe(409);
      expect(JSON.stringify(stale.body)).toContain("Reload");
      const publishKey = randomUUID();
      const published = await send("post", `/periods/${first.body.id}/publish`, {
        body: { version: 2 },
        key: publishKey,
      });
      const publishedAgain = await send("post", `/periods/${first.body.id}/publish`, {
        body: { version: 2 },
        key: publishKey,
      });
      expect(publishedAgain.status).toBe(201);
      expect(publishedAgain.body.publishedVersion).toBe(published.body.publishedVersion);
      const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
      expect(await f.repo.listPublications(scope, first.body.id)).toHaveLength(1);
      expect((await send("post", "/periods", { body, key: "bad key!" })).status).toBe(400);
      expect(
        (
          await http()
            .post("/shifts/periods")
            .set("Authorization", "Bearer manager")
            .set("x-workspace-id", f.workspaceA)
            .send(body)
        ).status
      ).toBe(400);
    });

    it("applies a template as open shifts and rejects stale or archived templates", async () => {
      const created = await send("post", "/templates", {
        body: {
          name: "Weekday desk",
          entries: [
            { dayOfWeek: 1, startTime: "08:00", endTime: "16:00", label: "Desk", headcount: 2 },
          ],
        },
      });
      expect(created.status).toBe(201);
      const template = created.body;
      const period = await createPeriod();
      const applied = await send("post", `/periods/${period.id}/apply-template`, {
        body: { version: 1, templateId: template.id, templateVersion: 1 },
      });
      expect(applied.status).toBe(201);
      expect(applied.body.shifts).toHaveLength(2);
      expect(applied.body.shifts.every((s: { staffId: string | null }) => s.staffId === null)).toBe(
        true
      );
      const updated = await send("patch", `/templates/${template.id}`, {
        body: {
          version: 1,
          name: "Weekday desk v2",
          entries: template.entries.map(({ id: _id, ...entry }: { id: string }) => entry),
        },
      });
      expect(updated.body.version).toBe(2);
      expect(
        (
          await send("post", `/periods/${period.id}/apply-template`, {
            body: { version: 2, templateId: template.id, templateVersion: 1 },
          })
        ).status
      ).toBe(409);
      await send("post", `/templates/${template.id}/archive`, { body: { version: 2 } });
      expect(
        (
          await send("post", `/periods/${period.id}/apply-template`, {
            body: { version: 2, templateId: template.id, templateVersion: 3 },
          })
        ).status
      ).toBe(409);
      expect(
        (await send("get", "/templates")).body.items.some(
          (t: { id: string }) => t.id === template.id
        )
      ).toBe(false);
      expect(
        (await send("get", "/templates?archived=all")).body.items.some(
          (t: { id: string }) => t.id === template.id
        )
      ).toBe(true);
    });
  }
);
