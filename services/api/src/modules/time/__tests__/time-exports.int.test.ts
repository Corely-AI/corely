import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";
import { periodScenario } from "./time-period-scenario";

type Line = { lineType: string; lineId: string; workDate: string; workedSeconds: number };

describe.skipIf(!timeTestsEnabled)("Working-time exports", () => {
  let prisma: PrismaService;
  let f: Awaited<ReturnType<typeof timeFixture>>;
  let s: Awaited<ReturnType<typeof periodScenario>>;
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

  it("exports approved periods once and adjusts after a correction and re-approval", async () => {
    let overview = await s.exportOverview();
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({ month: "2026-11", ready: [], batches: [] });
    expect(overview.body.notReady.map((item: { status: string }) => item.status)).toEqual([
      "open",
      "open",
    ]);
    expect((await s.approve()).status).toBe(200);
    const v1 = `${s.annaId}:2026-11:v1`;
    overview = await s.exportOverview();
    expect(overview.body.ready).toEqual([
      expect.objectContaining({ snapshotId: v1, kind: "period", workedSeconds: 12 * 3600 }),
    ]);

    const key = randomUUID();
    const first = await s.createExport([v1], key);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      schemaVersion: 1,
      month: "2026-11",
      createdBy: f.manager,
      totals: { staffCount: 1, lineCount: 2, periodLines: 2, workedSeconds: 12 * 3600 },
    });
    // A retry with the same key returns the same batch; another key cannot export it again.
    expect((await s.createExport([v1], key)).body).toEqual(first.body);
    const duplicate = await s.createExport([v1]);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({
      code: "Time:ExportNotReady",
      data: { notReady: [v1] },
    });
    expect((await s.createExport([`${s.annaId}:2026-11:v1`], key, "manager")).status).toBe(201);
    expect((await s.createExport(["unknown:2026-11:v1"], key)).status).toBe(409);
    expect((await s.period()).latestApproval.exportedBatchId).toBe(first.body.id);

    // Correction after export: the period reopens and must be re-approved before export.
    const requested = await s.requestAdjust(
      "clockify:e1",
      "2026-11-02T07:00:00.000Z",
      "2026-11-02T12:00:00.000Z"
    );
    await s.decide(requested.body.id);
    overview = await s.exportOverview();
    expect(overview.body.ready).toEqual([]);
    expect(overview.body.notReady).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ staffId: s.annaId, status: "changedAfterApproval" }),
      ])
    );
    expect((await s.approve()).status).toBe(200);
    const v2 = `${s.annaId}:2026-11:v2`;
    overview = await s.exportOverview();
    expect(overview.body.ready).toEqual([
      expect.objectContaining({
        snapshotId: v2,
        kind: "adjustment",
        previousBatchId: first.body.id,
      }),
    ]);
    const second = await s.createExport([v2]);
    expect(second.status).toBe(201);
    const original = (first.body.lines as Line[]).find((line) => line.workDate === "2026-11-02")!;
    expect(second.body.lines).toEqual([
      expect.objectContaining({
        lineType: "adjustment",
        workDate: "2026-11-02",
        workedSeconds: 3600,
        adjustsBatchId: first.body.id,
        adjustsLineId: original.lineId,
        sourceRecordIds: ["clockify:e1"],
      }),
    ]);
    // The first batch is unchanged: no silent replacement.
    const stored = await f.periodRepo.exportBatch(
      { tenantId: f.tenantA, workspaceId: f.workspaceA },
      first.body.id
    );
    expect(stored).toEqual(first.body);

    const csv = await f.http("get", `/time/exports/${second.body.id}/csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["cache-control"]).toContain("no-store");
    expect(csv.headers["content-disposition"]).toContain(
      `corely-time-2026-11-${second.body.id}.csv`
    );
    const rows = csv.text.trim().split("\r\n");
    expect(rows[0]).toMatch(/^schema_version,line_type,batch_id,/);
    expect(rows[1]).toContain(`,adjustment,${second.body.id},`);
    expect(rows[1]).toContain(`,${first.body.id},${original.lineId},${s.annaId},Anna,2026-11,`);
    expect(rows.at(-1)).toContain(",batch_total,");
    expect((await f.http("get", `/time/exports/${second.body.id}/csv`)).text).toBe(csv.text);

    const actions = await prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, action: { startsWith: "time.export." } },
    });
    expect(actions.map((row) => row.action).sort()).toEqual([
      "time.export.created",
      "time.export.created",
      "time.export.downloaded",
      "time.export.downloaded",
    ]);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: f.tenantA, eventType: "time.export.created" },
      })
    ).toBe(2);
    overview = await s.exportOverview();
    expect(overview.body.batches.map((batch: { id: string }) => batch.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);
  });

  it("never double counts concurrent export requests", async () => {
    await s.approve();
    const v1 = `${s.annaId}:2026-11:v1`;
    const results = await Promise.all(
      Array.from({ length: 4 }, () => s.createExport([v1], randomUUID()))
    );
    expect(results.map((result) => result.status).sort()).toEqual([201, 409, 409, 409]);
    const batches = await f.periodRepo.exportsForMonth(
      { tenantId: f.tenantA, workspaceId: f.workspaceA },
      "2026-11"
    );
    expect(batches).toHaveLength(1);
    expect(batches[0].totals.workedSeconds).toBe(12 * 3600);
  });

  it("enforces the export permission and tenant/workspace isolation", async () => {
    await s.approve();
    const batch = (await s.createExport([`${s.annaId}:2026-11:v1`])).body;
    for (const call of [
      () => f.http("get", "/time/exports?month=2026-11", "staff"),
      () => s.createExport([`${s.annaId}:2026-11:v1`], randomUUID(), "staff"),
      () => f.http("get", `/time/exports/${batch.id}/csv`, "staff"),
    ]) {
      expect((await call()).status).toBe(403);
    }
    // Another tenant's workspace and another workspace of the same tenant see nothing.
    const outsider = { workspace: f.workspaceB };
    expect(
      (await f.http("get", `/time/exports/${batch.id}/csv`, "outsider", undefined, outsider)).status
    ).toBe(404);
    const foreign = await f.http(
      "get",
      "/time/exports?month=2026-11",
      "outsider",
      undefined,
      outsider
    );
    expect(foreign.body).toMatchObject({ ready: [], batches: [] });
    expect(
      (
        await f.http("get", `/time/exports/${batch.id}/csv`, "manager", undefined, {
          workspace: f.workspaceA2,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await f.http(
          "post",
          `/time/periods/${s.annaId}/2026-11/approve`,
          "manager",
          { version: 0, contentHash: "a".repeat(64), acknowledgedWarnings: [] },
          { workspace: f.workspaceA2 }
        )
      ).status
    ).toBe(404);
    expect(
      (await f.http("get", `/time/periods/${s.annaId}/2026-11`, "outsider", undefined, outsider))
        .status
    ).toBe(404);
    await prisma.rolePermissionGrant.deleteMany({
      where: { roleId: f.managerRole, permissionKey: "time.export" },
    });
    expect((await s.exportOverview()).status).toBe(403);
  });
});
