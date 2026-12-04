import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AUDIT_PORT, type AuditPort } from "@corely/kernel";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { CrmMeetingSchema } from "@corely/contracts";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Private CRM meetings (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function fixture(label: string) {
    const owner = await t.org(label);
    const lead = (
      await t.api.post("/crm/leads").set(owner.auth).send({ firstName: "Synthetic" }).expect(201)
    ).body.lead.id as string;
    const input = {
      subject: "Private calendar subject",
      body: "Private reason",
      location: "Private location",
      attendees: ["private-attendee@example.test"],
      startsAt: "2026-12-10T09:00:00.000Z",
      endsAt: "2026-12-10T10:00:00.000Z",
      timeZone: "Europe/Berlin",
      target: { type: "lead", id: lead },
      expectedVersion: 0,
      idempotencyKey: "create",
    };
    return { ...owner, lead, input };
  }
  it("keeps private details out of activities and facts, replays creation, and denies generic mutation", async () => {
    const owner = await fixture("calendar-private"),
      foreign = await fixture("calendar-foreign");
    const first = CrmMeetingSchema.parse(
      (await t.api.post("/crm/calendar").set(owner.auth).send(owner.input).expect(201)).body
    );
    const replay = await t.api.post("/crm/calendar").set(owner.auth).send(owner.input).expect(201);
    expect(replay.body.id).toBe(first.id);
    const activity = await t.db.client.activity.findUniqueOrThrow({ where: { id: first.id } });
    expect(activity).toMatchObject({
      type: "MEETING",
      subject: "Busy",
      body: null,
      location: null,
    });
    expect(JSON.stringify(activity)).not.toMatch(
      /Private reason|Private calendar subject|private-attendee/
    );
    const facts = await t.db.client.outboxEvent.findMany({ where: { tenantId: owner.tenantId } });
    expect(JSON.stringify(facts)).not.toMatch(
      /Private reason|Private calendar subject|private-attendee/
    );
    await t.api
      .patch("/crm/activities/" + first.id)
      .set(owner.auth)
      .send({ subject: "Bypass" })
      .expect(400);
    await t.api
      .post("/crm/activities/" + first.id + "/complete")
      .set(owner.auth)
      .send({})
      .expect(400);
    await t.api
      .post("/crm/activities")
      .set(owner.auth)
      .send({
        type: "MEETING",
        subject: "Forged",
        leadId: owner.lead,
        metadata: { crmCalendarManaged: true },
      })
      .expect(400);
    const range = "?from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z";
    const own = await t.api
      .get("/crm/calendar" + range)
      .set(owner.auth)
      .expect(200);
    expect(own.body.items[0]).toMatchObject({
      subject: owner.input.subject,
      location: owner.input.location,
    });
    const other = await t.api
      .get("/crm/calendar" + range)
      .set(foreign.auth)
      .expect(200);
    expect(other.body.items).toEqual([]);
    await t.api
      .put("/crm/calendar/" + first.id)
      .set(foreign.auth)
      .send({ ...foreign.input, expectedVersion: 1 })
      .expect(404);
  });
  it("validates time ranges, handles stale edits and cancels atomically", async () => {
    const owner = await fixture("calendar-lifecycle");
    await t.api
      .post("/crm/calendar")
      .set(owner.auth)
      .send({ ...owner.input, endsAt: owner.input.startsAt })
      .expect(400);
    await t.api
      .post("/crm/calendar")
      .set(owner.auth)
      .send({ ...owner.input, timeZone: "Invalid/Zone" })
      .expect(400);
    const first = (await t.api.post("/crm/calendar").set(owner.auth).send(owner.input).expect(201))
      .body;
    const updated = (
      await t.api
        .put("/crm/calendar/" + first.id)
        .set(owner.auth)
        .send({ ...owner.input, expectedVersion: 1, subject: "Edited", idempotencyKey: "edit" })
        .expect(200)
    ).body;
    expect(updated.version).toBe(2);
    await t.api
      .put("/crm/calendar/" + first.id)
      .set(owner.auth)
      .send({ ...owner.input, expectedVersion: 1, idempotencyKey: "stale" })
      .expect(409);
    const transition = { expectedVersion: 2, status: "CANCELED", idempotencyKey: "cancel" };
    const canceled = await t.api
      .post("/crm/calendar/" + first.id + "/transition")
      .set(owner.auth)
      .send(transition)
      .expect(201);
    expect(canceled.body.status).toBe("CANCELED");
    await t.api
      .post("/crm/calendar/" + first.id + "/transition")
      .set(owner.auth)
      .send(transition)
      .expect(201);
    expect((await t.db.client.activity.findUniqueOrThrow({ where: { id: first.id } })).status).toBe(
      "CANCELED"
    );
    await t.api
      .put("/crm/calendar/" + first.id)
      .set(owner.auth)
      .send({ ...owner.input, expectedVersion: 3, idempotencyKey: "closed" })
      .expect(400);
  });
  it("rechecks record rights before returning a cached private transition", async () => {
    const owner = await fixture("calendar-replay-rights");
    const party = (
      await t.api
        .post("/customers")
        .set(owner.auth)
        .send({ displayName: "Private calendar contact" })
        .expect(201)
    ).body.id as string;
    const input = { ...owner.input, target: { type: "party", id: party } };
    const first = (await t.api.post("/crm/calendar").set(owner.auth).send(input).expect(201)).body;
    const change = { expectedVersion: 1, status: "COMPLETED", idempotencyKey: "complete" };
    await t.api
      .post("/crm/calendar/" + first.id + "/transition")
      .set(owner.auth)
      .send(change)
      .expect(201);
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        member.roleId,
        [
          "crm.deals.read",
          "crm.activities.read",
          "crm.activities.manage",
          "crm.calendar.read",
          "crm.calendar.manage",
        ].map((key) => ({ key, effect: "ALLOW" }))
      );
    await t.api
      .post("/crm/calendar/" + first.id + "/transition")
      .set(owner.auth)
      .send(change)
      .expect(403);
    await t.api.post("/crm/calendar").set(owner.auth).send(input).expect(403);
  });
  it("rolls back both private sidecar and activity if the audit fails", async () => {
    const owner = await fixture("calendar-rollback");
    const spies = [...new Set(t.module.get<AuditPort>(AUDIT_PORT, { each: true }))].map((port) =>
      vi.spyOn(port, "log").mockRejectedValue(new Error("synthetic audit failure"))
    );
    try {
      await t.api.post("/crm/calendar").set(owner.auth).send(owner.input).expect(500);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect(await t.db.client.activity.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    expect(
      await t.db.client.extKv.count({ where: { tenantId: owner.tenantId, moduleId: "crm" } })
    ).toBe(0);
    await t.api.post("/crm/calendar").set(owner.auth).send(owner.input).expect(201);
  });
});
