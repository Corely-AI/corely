import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";

describe.skipIf(!timeTestsEnabled)("Working-time corrections, visibility and isolation", () => {
  let prisma: PrismaService;
  let f: Awaited<ReturnType<typeof timeFixture>>;
  let annaId: string, managerStaffId: string;
  const REASON = "Synthetic: forgot to start the timer";
  beforeAll(async () => {
    process.env.DATABASE_URL = timeTestDatabaseUrl!;
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(async () => {
    await prisma?.onModuleDestroy();
  });
  beforeEach(async () => {
    f = await timeFixture(prisma);
    annaId = (await f.createStaff("Anna", f.staff)).id;
    managerStaffId = (await f.createStaff("Morgan Manager", f.manager)).id;
    f.clockify.entries.set("cu-anna", [
      entry("e1", "cu-anna", "2026-11-02T08:00:00.000Z", "2026-11-02T12:00:00.000Z"),
    ]);
    f.clockify.entries.set("cu-morgan", [
      entry("m1", "cu-morgan", "2026-11-03T08:00:00.000Z", "2026-11-03T12:00:00.000Z"),
    ]);
    await f.http("put", "/time/sources/clockify", "manager", {
      clockifyWorkspaceId: "cws000000000000000000001",
      region: "global",
      apiKey: "synthetic-clockify-key-0001",
    });
    await f.http("put", `/time/sources/links/${annaId}`, "manager", { providerUserId: "cu-anna" });
    await f.http("put", `/time/sources/links/${managerStaffId}`, "manager", {
      providerUserId: "cu-morgan",
    });
    expect((await f.http("post", "/time/sources/clockify/sync")).body.created).toBe(2);
  });
  afterEach(async () => {
    await f?.cleanup();
  });
  const adjust = (key = randomUUID(), startAt = "2026-11-02T07:30:00.000Z") =>
    f.http(
      "post",
      "/time/me/corrections",
      "staff",
      {
        kind: "adjust",
        recordId: "clockify:e1",
        startAt,
        endAt: "2026-11-02T12:00:00.000Z",
        type: "REGULAR",
        reason: REASON,
      },
      { key }
    );

  it("lets an employee request a correction and a reviewer approve it with a full trail", async () => {
    const mine = await f.http("get", "/time/me?month=2026-11", "staff");
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({
      staff: { id: annaId },
      canCorrect: true,
      workedSeconds: 4 * 3600,
    });
    const key = randomUUID();
    const requested = await adjust(key);
    expect(requested.status).toBe(201);
    expect(requested.body).toMatchObject({
      status: "pending",
      reason: REASON,
      original: { startAt: "2026-11-02T08:00:00.000Z" },
      basedOnRevision: 1,
    });
    // Same request identity replays; a different payload under it conflicts.
    expect((await adjust(key)).body.id).toBe(requested.body.id);
    expect((await adjust(key, "2026-11-02T07:00:00.000Z")).status).toBe(409);
    // A second pending request for the same record is refused.
    expect((await adjust()).status).toBe(409);

    const inbox = await f.http("get", "/time/corrections");
    expect(inbox.body.items).toHaveLength(1);
    expect(inbox.body.items[0]).toMatchObject({
      id: requested.body.id,
      reason: REASON,
      staffName: "Anna",
    });
    const decisionKey = randomUUID();
    const decide = (version: number, key = decisionKey) =>
      f.http(
        "post",
        `/time/corrections/${requested.body.id}/decision`,
        "manager",
        { decision: "approve", note: "Confirmed with the team", version },
        { key }
      );
    const approved = await decide(1);
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({ status: "approved", decidedBy: f.manager, version: 2 });
    expect((await decide(1)).body).toEqual(approved.body);
    expect((await decide(1, randomUUID())).status).toBe(409);

    const after = await f.http("get", "/time/me?month=2026-11", "staff");
    const [record] = after.body.days[0].records;
    expect(record).toMatchObject({
      corrected: true,
      original: { startAt: "2026-11-02T08:00:00.000Z" },
      effective: { startAt: "2026-11-02T07:30:00.000Z" },
    });
    expect(after.body.workedSeconds).toBe(4.5 * 3600);
    expect(after.body.corrections[0]).toMatchObject({
      reason: REASON,
      decisionNote: "Confirmed with the team",
      requestedBy: f.staff,
      decidedBy: f.manager,
    });
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, action: { startsWith: "time.correction." } },
    });
    expect(audit.map((row) => row.action).sort()).toEqual([
      "time.correction.approved",
      "time.correction.requested",
    ]);
    expect(JSON.stringify(audit)).not.toContain(REASON);
    const events = await prisma.outboxEvent.findMany({
      where: { tenantId: f.tenantA, eventType: "time.correction.decided" },
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(REASON);

    expect((await adjust(key)).body).toEqual(requested.body);

    // Provider change after approval: correction stays applied, record flagged for review.
    f.clockify.entries.set("cu-anna", [
      entry("e1", "cu-anna", "2026-11-02T08:15:00.000Z", "2026-11-02T12:00:00.000Z"),
    ]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.revised).toBe(1);
    const flagged = (await f.http("get", `/time/staff/${annaId}?month=2026-11`)).body.days[0]
      .records[0];
    expect(flagged).toMatchObject({
      flags: ["reviewRequired"],
      original: { startAt: "2026-11-02T08:15:00.000Z" },
      effective: { startAt: "2026-11-02T07:30:00.000Z" },
    });
    const reaffirmed = await adjust();
    expect(reaffirmed.body).toMatchObject({ status: "pending", basedOnRevision: 2 });
    const second = await f.http(
      "post",
      `/time/corrections/${reaffirmed.body.id}/decision`,
      "manager",
      { decision: "approve", version: 1 }
    );
    expect(second.body.decisionSequence).toBe(2);
  });

  it("rejects without changing data and supports add and void requests", async () => {
    const requested = await adjust();
    const rejected = await f.http(
      "post",
      `/time/corrections/${requested.body.id}/decision`,
      "manager",
      {
        decision: "reject",
        note: null,
        version: 1,
      }
    );
    expect(rejected.body.status).toBe("rejected");
    const view = await f.http("get", "/time/me?month=2026-11", "staff");
    expect(view.body.days[0].records[0]).toMatchObject({
      corrected: false,
      effective: { startAt: "2026-11-02T08:00:00.000Z" },
    });
    const added = await f.http("post", "/time/me/corrections", "staff", {
      kind: "add",
      startAt: "2026-11-04T08:00:00.000Z",
      endAt: "2026-11-04T10:00:00.000Z",
      type: "REGULAR",
      reason: "Synthetic: worked without a timer",
    });
    const voided = await f.http("post", "/time/me/corrections", "staff", {
      kind: "void",
      recordId: "clockify:e1",
      reason: "Synthetic: duplicate entry",
    });
    for (const item of [added.body, voided.body]) {
      await f.http("post", `/time/corrections/${item.id}/decision`, "manager", {
        decision: "approve",
        version: 1,
      });
    }
    const result = await f.http("get", "/time/me?month=2026-11", "staff");
    expect(result.body.workedSeconds).toBe(2 * 3600);
    const flags = result.body.days.flatMap(
      (day: { records: Array<{ origin: string; flags: string[] }> }) =>
        day.records.map((r) => [r.origin, r.flags])
    );
    expect(flags).toEqual([
      ["provider", ["voided"]],
      ["manual", []],
    ]);
  });

  it("enforces own-record scope, review permission and self-approval rules", async () => {
    // Staff cannot read others' records, the inbox or decide anything.
    expect((await f.http("get", `/time/staff/${managerStaffId}`, "staff")).status).toBe(403);
    expect((await f.http("get", "/time/staff", "staff")).status).toBe(403);
    expect((await f.http("get", "/time/corrections", "staff")).status).toBe(403);
    // Staff cannot correct someone else's record.
    const foreign = await f.http("post", "/time/me/corrections", "staff", {
      kind: "void",
      recordId: "clockify:m1",
      reason: "Not mine",
    });
    expect(foreign.status).toBe(404);
    // A reviewer cannot approve their own request, and it is not in their inbox.
    const own = await f.http("post", "/time/me/corrections", "manager", {
      kind: "void",
      recordId: "clockify:m1",
      reason: "Synthetic: manager's own duplicate",
    });
    expect(own.status).toBe(201);
    expect((await f.http("get", "/time/corrections")).body.items).toEqual([]);
    const self = await f.http("post", `/time/corrections/${own.body.id}/decision`, "manager", {
      decision: "approve",
      version: 1,
    });
    expect(self.status).toBe(403);
    const requested = await adjust();
    expect(requested.status).toBe(201);
    await f.grant(f.staffRole, ["time.records.read"]);
    expect(
      (
        await f.http("post", `/time/corrections/${own.body.id}/decision`, "staff", {
          decision: "approve",
          version: 1,
        })
      ).status
    ).toBe(403);
    // Record readers without review permission never see other people's reasons.
    const readOnly = await f.http("get", `/time/staff/${managerStaffId}?month=2026-11`, "staff");
    expect(readOnly.status).toBe(200);
    expect(readOnly.body.corrections[0]).toMatchObject({ reason: null, decisionNote: null });
    expect(JSON.stringify(readOnly.body)).not.toContain("manager's own duplicate");
    const overview = await f.http("get", "/time/staff?month=2026-11", "staff");
    expect(overview.body).toMatchObject({ canReview: false, pendingCorrections: 2 });
    expect(JSON.stringify(overview.body)).not.toContain("Synthetic:");
  });

  it("isolates tenants and workspaces and honours the app entitlement", async () => {
    expect((await f.http("get", `/time/staff/${annaId}`, "outsider")).status).toBe(403);
    expect(
      (
        await f.http("get", `/time/staff/${annaId}`, "outsider", undefined, {
          workspace: f.workspaceB,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await f.http("get", `/time/staff/${annaId}`, "manager", undefined, {
          workspace: f.workspaceA2,
        })
      ).status
    ).toBe(404);
    const requested = await adjust();
    expect(
      (
        await f.http(
          "post",
          `/time/corrections/${requested.body.id}/decision`,
          "manager",
          { decision: "approve", version: 1 },
          { workspace: f.workspaceA2 }
        )
      ).status
    ).toBe(404);
    const other = await f.http("get", "/time/corrections", "outsider", undefined, {
      workspace: f.workspaceB,
    });
    expect(other.body.items).toEqual([]);
    // Staff with no linked profile in a workspace get a clear not-found.
    expect(
      (await f.http("get", "/time/me", "outsider", undefined, { workspace: f.workspaceB })).status
    ).toBe(404);
    await prisma.tenantAppInstall.updateMany({
      where: { tenantId: f.tenantA, appId: "time" },
      data: { enabled: false },
    });
    expect((await f.http("get", "/time/me", "staff")).status).toBe(403);
  });
});
