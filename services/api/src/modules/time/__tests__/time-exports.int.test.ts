import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import type { TimeExportBatch, TimeExportLine, TimePeriodSnapshot } from "@corely/contracts";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";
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

  it("stores batches beyond one extension-storage value in line chunks", async () => {
    const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
    const id = randomUUID();
    const hash = "d".repeat(64);
    // 50 staff × 31 days with four source records per day: well over 1 MiB of lines.
    const lines: TimeExportLine[] = [];
    const periods: TimeExportBatch["periods"] = [];
    for (let staff = 1; staff <= 50; staff += 1) {
      const staffId = `synthetic-staff-${String(staff).padStart(2, "0")}`;
      const snapshotId = `${staffId}:2026-11:v1`;
      for (let day = 1; day <= 31; day += 1) {
        const lineNo = lines.length + 1;
        lines.push({
          lineId: `${id}-${String(lineNo).padStart(4, "0")}`,
          lineNo,
          lineType: "period",
          staffId,
          staffName: `Synthetic Staff ${staff}`,
          month: "2026-11",
          timeZone: "Europe/Berlin",
          workDate: `2026-${day > 30 ? "12-01" : `11-${String(day).padStart(2, "0")}`}`,
          workedSeconds: 8 * 3600,
          breakSeconds: 1800,
          sourceRecordIds: [1, 2, 3, 4].map(
            (n) => `clockify:synthetic-entry-${staff}-${day}-${n}-${"x".repeat(60)}`
          ),
          snapshotId,
          snapshotHash: hash,
          approvalVersion: 1,
          adjustsBatchId: null,
          adjustsLineId: null,
        });
      }
      periods.push({
        staffId,
        staffName: `Synthetic Staff ${staff}`,
        snapshotId,
        snapshotHash: hash,
        approvalVersion: 1,
        kind: "period",
        previousSnapshotId: null,
        previousBatchId: null,
        lineCount: 31,
        workedSeconds: 31 * 8 * 3600,
        breakSeconds: 31 * 1800,
      });
    }
    const batch: TimeExportBatch = {
      id,
      workspaceId: f.workspaceA,
      month: "2026-11",
      sequence: 1,
      schemaVersion: 1,
      timeZone: "Europe/Berlin",
      createdBy: f.manager,
      createdAt: "2026-12-01T09:00:00.000Z",
      periods,
      lines,
      totals: {
        staffCount: 50,
        lineCount: lines.length,
        periodLines: lines.length,
        adjustmentLines: 0,
        workedSeconds: lines.length * 8 * 3600,
        breakSeconds: lines.length * 1800,
      },
    };
    expect(Buffer.byteLength(JSON.stringify(batch))).toBeGreaterThan(1024 * 1024);
    await f.repo.transaction(scope, (tx) => f.periodRepo.createExport(scope, batch, tx));
    expect(await f.periodRepo.exportBatch(scope, id)).toEqual(batch);
    expect(await f.periodRepo.exportsForMonth(scope, "2026-11")).toEqual([batch]);
    expect(await f.periodRepo.exportsForMonth(scope, "2026-10")).toEqual([]);
    const exported = await f.periodRepo.exportedBatchIds(scope, [
      periods[0].snapshotId,
      "synthetic-staff-99:2026-11:v1",
    ]);
    expect([...exported]).toEqual([[periods[0].snapshotId, id]]);
    const countChunks = () =>
      prisma.extKv.count({
        where: {
          tenantId: f.tenantA,
          moduleId: "time",
          scope: { endsWith: ":export-lines:2026-11" },
        },
      });
    const chunks = await countChunks();
    expect(chunks).toBeGreaterThan(1);
    // Duplicate-snapshot rejection must roll back the header, index and chunks.
    const rejectedId = randomUUID();
    await expect(
      f.repo.transaction(scope, (tx) =>
        f.periodRepo.createExport(scope, { ...batch, id: rejectedId, sequence: 2 }, tx)
      )
    ).rejects.toThrow();
    expect(await f.periodRepo.exportBatch(scope, rejectedId)).toBeNull();
    expect(await f.periodRepo.exportsForMonth(scope, "2026-11")).toEqual([batch]);
    expect(await countChunks()).toBe(chunks);
  });

  it("round-trips an oversized immutable approval snapshot", async () => {
    const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
    expect((await s.approve()).status).toBe(200);
    const approval = (await s.period()).latestApproval.snapshotId;
    const small = (await f.periodRepo.snapshot(scope, approval))!;
    const records = Array.from({ length: 4000 }, (_, index) => ({
      ...small.content.records[0],
      recordId: `clockify:synthetic-${index}`,
    }));
    const large: TimePeriodSnapshot = {
      ...small,
      id: randomUUID(),
      content: { ...small.content, records },
    };
    expect(Buffer.byteLength(JSON.stringify(large))).toBeGreaterThan(1024 * 1024);
    await f.repo.transaction(scope, (tx) => f.periodRepo.createSnapshot(scope, large, tx));
    expect(await f.periodRepo.snapshot(scope, large.id)).toEqual(large);
    expect(await f.periodRepo.snapshot(scope, approval)).toEqual(small);
  });

  it("refuses a first export for an approved month with no counted time", async () => {
    const staffId = (await f.createStaff("Cleo")).id;
    expect((await s.approve(staffId)).status).toBe(200);
    expect((await s.exportOverview()).body.ready).toEqual([]);
    const refused = await s.createExport([`${staffId}:2026-11:v1`]);
    expect(refused.body.code).toBe("Time:ExportNotReady");
  });

  it("never exports a re-approval without per-day changes as an empty adjustment", async () => {
    await s.approve();
    const first = (await s.createExport([`${s.annaId}:2026-11:v1`])).body;
    const original = f.clockify.entries.get("cu-anna")!;
    // Clockify moves one interval within the same day and back: same per-day totals.
    f.clockify.entries.set("cu-anna", [
      { ...original[0], startAt: "2026-11-02T09:00:00.000Z", endAt: "2026-11-02T13:00:00.000Z" },
      original[1],
    ]);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.revised).toBe(1);
    expect((await s.period()).status).toBe("changedAfterApproval");
    expect((await s.approve()).status).toBe(200);
    const overview = (await s.exportOverview()).body;
    expect(overview.ready).toEqual([]);
    expect(overview.unchanged).toEqual([
      expect.objectContaining({
        staffId: s.annaId,
        snapshotId: `${s.annaId}:2026-11:v2`,
        exportedBatchId: first.id,
      }),
    ]);
    const refused = await s.createExport([`${s.annaId}:2026-11:v2`]);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("Time:ExportNotReady");
    expect((await s.period()).latestApproval).toMatchObject({
      approvalVersion: 2,
      exportedBatchId: first.id,
    });
  });

  it("reopens a month and blocks its export after an overlap arrives from the prior month", async () => {
    const regular = entry(
      "early",
      "cu-anna",
      "2026-11-01T00:00:00.000Z",
      "2026-11-01T02:00:00.000Z"
    );
    f.clockify.entries.get("cu-anna")!.push(regular);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.created).toBe(1);
    expect((await s.approve()).status).toBe(200);
    const approved = await s.period();
    const overlapping = entry(
      "late",
      "cu-anna",
      "2026-10-31T22:30:00.000Z",
      "2026-11-01T00:30:00.000Z"
    );
    f.clockify.entries.get("cu-anna")!.push(overlapping);
    expect((await f.http("post", "/time/sources/clockify/sync")).body.created).toBe(1);

    expect(await s.period()).toMatchObject({
      status: "changedAfterApproval",
      contentHash: approved.contentHash,
      warnings: [expect.objectContaining({ code: "overlapping", recordId: "clockify:early" })],
    });
    expect((await s.exportOverview()).body.ready).toEqual([]);
    expect((await s.createExport([`${s.annaId}:2026-11:v1`])).body.code).toBe(
      "Time:ExportNotReady"
    );
    expect((await s.approve(s.annaId, { acknowledged: ["clockify:early"] })).status).toBe(200);
    expect((await s.createExport([`${s.annaId}:2026-11:v2`])).status).toBe(201);
  });

  it("requires the old month's offset before delivering a shift in the new month", async () => {
    f.clockify.entries
      .get("cu-anna")!
      .push(entry("boundary", "cu-anna", "2026-11-30T23:30:00.000Z", "2026-12-01T00:30:00.000Z"));
    expect(
      (await f.http("post", "/time/sources/clockify/sync", "manager", { month: "2026-12" })).body
        .created
    ).toBe(1);
    const path = `/time/periods/${s.annaId}/2026-12`;
    async function approveDecember() {
      const current = (await f.http("get", path)).body;
      return f.http("post", `${path}/approve`, "manager", {
        version: current.version,
        contentHash: current.contentHash,
        acknowledgedWarnings: [],
      });
    }
    const exportDecember = (version: number) =>
      f.http("post", "/time/exports", "manager", {
        month: "2026-12",
        snapshotIds: [`${s.annaId}:2026-12:v${version}`],
      });
    expect((await approveDecember()).status).toBe(200);
    const delivered = await exportDecember(1);
    expect(delivered.status).toBe(201);
    expect(delivered.body.totals.workedSeconds).toBe(3600);
    f.setTimeZone("UTC");

    expect((await s.approve()).status).toBe(200);
    const novemberId = `${s.annaId}:2026-11:v1`;
    expect((await s.exportOverview()).body.ready).toEqual([]);
    expect((await s.createExport([novemberId])).body.code).toBe("Time:ExportNotReady");
    expect((await f.http("get", path)).body).toMatchObject({
      status: "changedAfterApproval",
      history: expect.arrayContaining([expect.objectContaining({ reasonCode: "timeZoneChanged" })]),
    });
    expect((await approveDecember()).status).toBe(200);
    const offset = await exportDecember(2);
    expect(offset.status).toBe(201);
    expect(offset.body.totals.workedSeconds).toBe(-3600);
    expect((await s.createExport([novemberId])).status).toBe(201);
    const original = await f.http("get", `/time/exports/${delivered.body.id}/csv`);
    expect(original.text).toContain("Europe/Berlin");
  });

  it("exports the approved local days and preserves the batch after a time-zone change", async () => {
    f.clockify.entries.set("cu-anna", [
      ...f.clockify.entries.get("cu-anna")!,
      entry("e9", "cu-anna", "2026-11-30T23:30:00.000Z", "2026-12-01T00:30:00.000Z"),
    ]);
    expect(
      (await f.http("post", "/time/sources/clockify/sync", "manager", { month: "2026-12" })).body
        .created
    ).toBe(1);
    const december = await f.http("get", `/time/staff/${s.annaId}?month=2026-12`);
    expect(december.body.days[0].records[0].id).toBe("clockify:e9");
    expect((await s.approve()).status).toBe(200);
    const anna = (await s.createExport([`${s.annaId}:2026-11:v1`])).body;
    f.setTimeZone("UTC");
    expect((await s.period()).status).toBe("approved");
    expect(anna.timeZone).toBe("Europe/Berlin");
    // 30 Nov 23:30 UTC is 1 Dec in Berlin: not in the Berlin-approved November.
    expect(anna.lines.map((line: Line) => line.workDate)).toEqual(["2026-11-02", "2026-11-03"]);
    expect(
      anna.lines.every((line: { timeZone: string }) => line.timeZone === "Europe/Berlin")
    ).toBe(true);
    const csv = await f.http("get", `/time/exports/${anna.id}/csv`);
    expect(csv.text.trim().split("\r\n").at(-1)).toContain(",2026-11,Europe/Berlin,");
  });
});
