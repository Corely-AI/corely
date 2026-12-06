import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";
import { periodScenario } from "./time-period-scenario";

describe.skipIf(!timeTestsEnabled)("Working-time period review", () => {
  let prisma: PrismaService;
  let f: Awaited<ReturnType<typeof timeFixture>>;
  let s: Awaited<ReturnType<typeof periodScenario>>;
  const NOTE = "Synthetic: please add the missing Friday";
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
    s = await periodScenario(f);
  });
  afterEach(async () => {
    await f?.cleanup();
  });

  it("blocks approval on pending corrections, returns with a private note, then approves", async () => {
    expect(await s.period()).toMatchObject({
      status: "open",
      version: 0,
      workedSeconds: 12 * 3600,
      blockers: [],
      warnings: [],
      latestApproval: null,
      canReview: true,
      ownPeriod: false,
    });
    const requested = await s.requestAdjust(
      "clockify:e1",
      "2026-11-02T07:30:00.000Z",
      "2026-11-02T12:00:00.000Z"
    );
    expect(requested.status).toBe(201);
    const blocked = await s.approve();
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      code: "Time:PeriodBlocked",
      data: {
        blockers: [
          { code: "pendingCorrection", recordId: "clockify:e1", correctionId: requested.body.id },
        ],
      },
    });
    expect(JSON.stringify(blocked.body)).not.toContain("Synthetic: timer");

    const returned = await s.returnPeriod(NOTE);
    expect(returned.status).toBe(200);
    expect(returned.body).toMatchObject({ status: "returned", version: 1, returnNote: NOTE });
    const mine = await f.http("get", "/time/me/period?month=2026-11", "staff");
    expect(mine.body).toMatchObject({
      status: "returned",
      returnNote: NOTE,
      ownPeriod: true,
      canReview: false,
      blockers: [{ code: "pendingCorrection" }],
    });
    // Return is allowed only from open or changed periods.
    expect((await s.returnPeriod("again")).status).toBe(409);

    // The correction is approved; a stale content hash is refused before approval.
    expect((await s.decide(requested.body.id)).status).toBe(201);
    const stale = await s.approve(s.annaId, {
      body: { version: 1, contentHash: returned.body.contentHash, acknowledgedWarnings: [] },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("Time:PeriodContentChanged");
    const key = randomUUID();
    const approved = await s.approve(s.annaId, { key });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({
      status: "approved",
      version: 2,
      returnNote: null,
      latestApproval: {
        approvalVersion: 1,
        snapshotId: `${s.annaId}:2026-11:v1`,
        workedSeconds: 12.5 * 3600,
        approvedBy: f.manager,
        exportedBatchId: null,
      },
    });
    // Replaying the same request returns the same state; a new approval is refused.
    const replay = await s.approve(s.annaId, {
      key,
      body: { version: 1, contentHash: approved.body.contentHash, acknowledgedWarnings: [] },
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(approved.body);
    expect((await s.approve()).body.code).toBe("Time:PeriodAlreadyApproved");
    expect(approved.body.history.map((item: { type: string }) => item.type)).toEqual([
      "returned",
      "approved",
    ]);

    const snapshot = await f.periodRepo.snapshot(
      { tenantId: f.tenantA, workspaceId: f.workspaceA },
      `${s.annaId}:2026-11:v1`
    );
    expect(snapshot?.content.records[0]).toMatchObject({
      recordId: "clockify:e1",
      providerEntryId: "e1",
      sourceRevision: 1,
      correctionIds: [requested.body.id],
      startAt: "2026-11-02T07:30:00.000Z",
    });
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, action: { startsWith: "time.period." } },
      orderBy: { createdAt: "asc" },
    });
    expect(audit.map((row) => row.action)).toEqual([
      "time.period.returned",
      "time.period.approved",
    ]);
    const events = await prisma.outboxEvent.findMany({
      where: { tenantId: f.tenantA, eventType: { startsWith: "time.period." } },
    });
    expect(events.map((row) => row.eventType).sort()).toEqual([
      "time.period.approved",
      "time.period.returned",
    ]);
    expect(JSON.stringify([audit, events])).not.toContain(NOTE);
  });

  it("requires explicit warning acknowledgement and replays the same approval", async () => {
    const added = await f.http("post", "/time/me/corrections", "staff", {
      kind: "add",
      startAt: "2026-11-03T15:00:00.000Z",
      endAt: "2026-11-03T17:00:00.000Z",
      type: "REGULAR",
      reason: "Synthetic: stock count",
    });
    await s.decide(added.body.id);
    const current = await s.period();
    expect(current.warnings.map((item: { code: string }) => item.code)).toEqual([
      "overlapping",
      "overlapping",
    ]);
    const partial = await s.approve(s.annaId, { acknowledged: ["clockify:e2"] });
    expect(partial.status).toBe(409);
    expect(partial.body).toMatchObject({
      code: "Time:PeriodWarningsNotAcknowledged",
      data: { warnings: [{ recordId: `manual:${added.body.id}` }] },
    });
    const body = {
      version: current.version,
      contentHash: current.contentHash,
      acknowledgedWarnings: ["clockify:e2", `manual:${added.body.id}`],
    };
    const key = randomUUID();
    const first = await s.approve(s.annaId, { key, body });
    expect(first.status).toBe(200);
    const again = await s.approve(s.annaId, { key, body });
    expect(again.body).toEqual(first.body);
    expect(
      (await s.approve(s.annaId, { key, body: { ...body, acknowledgedWarnings: [] } })).status
    ).toBe(409);
    const snapshot = await f.periodRepo.snapshot(
      { tenantId: f.tenantA, workspaceId: f.workspaceA },
      `${s.annaId}:2026-11:v1`
    );
    expect(snapshot?.acknowledgedWarnings).toHaveLength(2);
  });

  it("forbids self-review and review without the permission", async () => {
    const own = await s.period(s.managerStaffId);
    expect(own).toMatchObject({ ownPeriod: true, canReview: false });
    const selfApprove = await s.approve(s.managerStaffId);
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.code).toBe("Time:OwnPeriod");
    expect((await s.returnPeriod("Synthetic", s.managerStaffId)).status).toBe(403);
    // Staff have neither records.read nor periods.review.
    expect((await f.http("get", `/time/periods/${s.annaId}/2026-11`, "staff")).status).toBe(403);
    const body = { version: 0, contentHash: "a".repeat(64), acknowledgedWarnings: [] };
    expect((await s.approve(s.annaId, { token: "staff", body })).status).toBe(403);
    // A record reader without review permission sees state but not the return note.
    await s.returnPeriod(NOTE);
    await f.grant(f.staffRole, ["time.records.read"]);
    const reader = await s.period(s.managerStaffId, "staff");
    expect(reader).toMatchObject({ canReview: false, ownPeriod: false });
    const annaAsReader = await f.http("get", `/time/periods/${s.annaId}/2026-11`, "staff");
    // Anna reading her own period keeps her note; review stays impossible.
    expect(annaAsReader.body).toMatchObject({
      ownPeriod: true,
      canReview: false,
      returnNote: NOTE,
    });
    await prisma.rolePermissionGrant.deleteMany({
      where: { roleId: f.managerRole, permissionKey: "time.periods.review" },
    });
    expect(await s.period()).toMatchObject({
      status: "returned",
      canReview: false,
      ownPeriod: false,
      returnNote: null,
    });
    expect((await s.approve()).status).toBe(403);
  });

  it("reopens an approved period after an approved correction or a provider change", async () => {
    expect((await s.approve()).status).toBe(200);
    // Correction requests are still allowed on approved periods.
    const requested = await s.requestAdjust(
      "clockify:e2",
      "2026-11-03T07:00:00.000Z",
      "2026-11-03T16:00:00.000Z"
    );
    expect(requested.status).toBe(201);
    expect((await s.period()).status).toBe("approved");
    await s.decide(requested.body.id);
    const reopened = await s.period();
    expect(reopened).toMatchObject({
      status: "changedAfterApproval",
      version: 2,
      latestApproval: { approvalVersion: 1, workedSeconds: 12 * 3600 },
      workedSeconds: 13 * 3600,
    });
    expect(reopened.history.at(-1)).toMatchObject({
      type: "reopened",
      reasonCode: "correctionApproved",
    });
    // Rejected corrections and unchanged syncs never reopen.
    expect((await s.approve()).status).toBe(200);
    const again = await s.requestAdjust(
      "clockify:e1",
      "2026-11-02T07:00:00.000Z",
      "2026-11-02T12:00:00.000Z"
    );
    await s.decide(again.body.id, "reject");
    expect((await f.http("post", "/time/sources/clockify/sync")).body.unchanged).toBe(3);
    expect((await s.period()).status).toBe("approved");

    f.clockify.entries.set("cu-anna", [
      { ...f.clockify.entries.get("cu-anna")![0], endAt: "2026-11-02T13:00:00.000Z" },
      f.clockify.entries.get("cu-anna")![1],
    ]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.revised).toBe(1);
    const changed = await s.period();
    expect(changed).toMatchObject({
      status: "changedAfterApproval",
      latestApproval: { approvalVersion: 2 },
    });
    expect(changed.history.at(-1)).toMatchObject({ type: "reopened", reasonCode: "sourceChanged" });
    const reopenAudit = await prisma.auditLog.count({
      where: { tenantId: f.tenantA, action: "time.period.reopened" },
    });
    expect(reopenAudit).toBe(2);
    expect((await s.approve()).body.latestApproval.approvalVersion).toBe(3);
  });

  it("evaluates exactly the month with the bounded reads of the month views", async () => {
    expect((await s.approve()).status).toBe(200);
    const approved = await s.period();
    // An October entry (outside November and its evaluation margin) changes nothing.
    f.clockify.entries.set("cu-anna", [
      ...f.clockify.entries.get("cu-anna")!,
      entry("e3", "cu-anna", "2026-10-20T08:00:00.000Z", "2026-10-20T10:00:00.000Z"),
    ]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.created).toBe(1);
    expect(await s.period()).toMatchObject({
      status: "approved",
      contentHash: approved.contentHash,
      workedSeconds: 12 * 3600,
    });
    const october = await f.http("get", `/time/periods/${s.annaId}/2026-10`, "manager");
    expect(october.body).toMatchObject({ status: "open", workedSeconds: 2 * 3600 });

    // A correction moving that entry into November is read by id and reopens the period.
    const moved = await s.requestAdjust(
      "clockify:e3",
      "2026-11-10T08:00:00.000Z",
      "2026-11-10T10:00:00.000Z"
    );
    expect(moved.status).toBe(201);
    await s.decide(moved.body.id);
    const reopened = await s.period();
    expect(reopened).toMatchObject({ status: "changedAfterApproval", workedSeconds: 14 * 3600 });
    const month = await f.http("get", `/time/staff/${s.annaId}?month=2026-11`, "manager");
    expect(month.body.workedSeconds).toBe(reopened.workedSeconds);
    expect(
      (await f.http("get", `/time/periods/${s.annaId}/2026-10`, "manager")).body.workedSeconds
    ).toBe(0);
  });

  it("forbids reviewing an own period even when the own profile is archived", async () => {
    const archived = await f.usecase.command(
      "archive",
      s.managerStaffId,
      { version: 1 },
      randomUUID(),
      f.ctx
    );
    expect(archived.archivedAt).toBeTruthy();
    expect(await s.period(s.managerStaffId)).toMatchObject({ ownPeriod: true, canReview: false });
    const selfApprove = await s.approve(s.managerStaffId);
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.code).toBe("Time:OwnPeriod");
    expect((await s.returnPeriod("Synthetic", s.managerStaffId)).status).toBe(403);
  });

  it("ignores provider changes that do not touch exported content", async () => {
    expect((await s.approve()).status).toBe(200);
    const approved = await s.period();
    const [e1, e2] = f.clockify.entries.get("cu-anna")!;
    f.clockify.entries.set("cu-anna", [{ ...e1, description: "Synthetic: renamed task" }, e2]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body).toMatchObject({
      status: "completed",
      revised: 1,
    });
    expect(await s.period()).toMatchObject({
      status: "approved",
      version: approved.version,
      contentHash: approved.contentHash,
    });
  });

  it("reopens a period when a material revision leaves its unchanged effective time disputed", async () => {
    const requested = await s.requestAdjust(
      "clockify:e1",
      "2026-11-02T07:30:00.000Z",
      "2026-11-02T12:00:00.000Z"
    );
    expect((await s.decide(requested.body.id)).status).toBe(201);
    expect((await s.approve()).status).toBe(200);
    const before = await s.period();
    const [original, other] = f.clockify.entries.get("cu-anna")!;
    f.clockify.entries.set("cu-anna", [{ ...original, endAt: "2026-11-02T12:30:00.000Z" }, other]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.revised).toBe(1);
    expect(await s.period()).toMatchObject({
      status: "changedAfterApproval",
      contentHash: before.contentHash,
      blockers: [expect.objectContaining({ code: "reviewRequired" })],
    });
  });

  it("includes intervals intersecting the month when they start before the margin", async () => {
    f.clockify.entries
      .get("cu-anna")!
      .push(entry("long", "cu-anna", "2026-10-28T07:00:00.000Z", "2026-11-03T00:00:00.000Z"));
    expect((await f.http("post", "/time/sources/clockify/sync")).body.created).toBe(1);
    const response = await f.http("get", `/time/staff/${s.annaId}?month=2026-11`);
    expect(response.status).toBe(200);
    expect(response.body.period).toMatchObject({
      workedSeconds: response.body.workedSeconds,
      warnings: [expect.objectContaining({ code: "overlapping", recordId: "clockify:e1" })],
    });
    expect(response.body.period.contentHash).toBe((await s.period()).contentHash);
  });

  it("reopens with timeZoneChanged when the workspace zone changed since approval", async () => {
    expect((await s.approve()).status).toBe(200);
    f.setTimeZone("UTC");
    const stale = await s.createExport([`${s.annaId}:2026-11:v1`]);
    expect(stale.body.code).toBe("Time:ExportNotReady");
    const reopened = await s.period();
    expect(reopened.status).toBe("changedAfterApproval");
    expect(reopened.history.at(-1)).toMatchObject({
      type: "reopened",
      reasonCode: "timeZoneChanged",
    });
  });

  it("shows a pending correction in the current record's month after the source moves it", async () => {
    const requested = await s.requestAdjust(
      "clockify:e1",
      "2026-10-25T08:00:00.000Z",
      "2026-10-25T12:00:00.000Z"
    );
    expect(requested.status).toBe(201);
    const [original, other] = f.clockify.entries.get("cu-anna")!;
    f.clockify.entries.set("cu-anna", [
      { ...original, startAt: "2026-12-05T08:00:00.000Z", endAt: "2026-12-05T12:00:00.000Z" },
      other,
    ]);
    expect(
      (await f.http("post", "/time/sources/clockify/sync", "manager", { month: "2026-12" })).body
        .revised
    ).toBe(1);
    const december = await f.http("get", `/time/staff/${s.annaId}?month=2026-12`);
    expect(december.body.period.blockers).toContainEqual(
      expect.objectContaining({ code: "pendingCorrection", correctionId: requested.body.id })
    );
    expect(december.body.corrections).toContainEqual(
      expect.objectContaining({ id: requested.body.id })
    );
  });

  it("re-evaluates only the months a change can affect", async () => {
    f.clockify.entries.set("cu-anna", [
      ...f.clockify.entries.get("cu-anna")!,
      entry("e3", "cu-anna", "2026-10-20T08:00:00.000Z", "2026-10-20T10:00:00.000Z"),
    ]);
    await f.http("post", "/time/sources/clockify/sync");
    const october = await f.http("get", `/time/periods/${s.annaId}/2026-10`, "manager");
    const approvedOctober = await f.http(
      "post",
      `/time/periods/${s.annaId}/2026-10/approve`,
      "manager",
      {
        version: october.body.version,
        contentHash: october.body.contentHash,
        acknowledgedWarnings: [],
      },
      { key: randomUUID() }
    );
    expect(approvedOctober.status).toBe(200);
    expect((await s.approve()).status).toBe(200);
    const loaded = vi.spyOn(f.periodRepo, "period");
    const [e1, e2] = f.clockify.entries.get("cu-anna")!;
    f.clockify.entries.set("cu-anna", [
      e1,
      { ...e2, endAt: "2026-11-03T17:00:00.000Z" },
      ...f.clockify.entries.get("cu-anna")!.slice(2),
    ]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.revised).toBe(1);
    const months = new Set(loaded.mock.calls.map((call) => call[2]));
    loaded.mockRestore();
    expect([...months]).toEqual(["2026-11"]);
    expect((await s.period()).status).toBe("changedAfterApproval");
    const after = await f.http("get", `/time/periods/${s.annaId}/2026-10`, "manager");
    expect(after.body).toMatchObject({ status: "approved", version: approvedOctober.body.version });
  });
});
