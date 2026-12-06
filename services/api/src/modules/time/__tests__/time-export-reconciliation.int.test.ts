import type { TimeExportBatch } from "@corely/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";
import { buildExportBatch, previousExport, withoutExportedTime } from "../domain/time-export";
import { addMonths } from "../domain/time-zone";
import { periodScenario } from "./time-period-scenario";

describe.skipIf(!timeTestsEnabled)("Working-time export reconciliation", () => {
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

  async function approveMonth(staffId: string, month: string) {
    const path = `/time/periods/${staffId}/${month}`;
    const { body } = await f.http("get", path);
    const result = await f.http("post", `${path}/approve`, "manager", {
      version: body.version,
      contentHash: body.contentHash,
      acknowledgedWarnings: [],
    });
    expect(result.status).toBe(200);
  }

  const exportMonth = (
    staffId: string,
    month: string,
    version: number,
    extra: object = {},
    key = randomUUID()
  ) =>
    f.http(
      "post",
      "/time/exports",
      "manager",
      {
        month,
        snapshotIds: [`${staffId}:${month}:v${version}`],
        ...extra,
      },
      { key }
    );

  it("requires a replacement after an offset even when the approval matches the original", async () => {
    const month = "2026-11";
    await approveMonth(s.annaId, month);
    const paid = await exportMonth(s.annaId, month, 1);
    expect(paid.status).toBe(201);
    const original = paid.body as TimeExportBatch;
    const scope = { tenantId: f.tenantA, workspaceId: f.workspaceA };
    const previous = previousExport([original], s.annaId)!;
    const snapshot = (await f.periodRepo.snapshot(scope, previous.snapshotId))!;
    const offset = buildExportBatch({
      id: randomUUID(),
      workspaceId: f.workspaceA,
      month,
      sequence: 2,
      timeZone: original.timeZone,
      createdBy: original.createdBy,
      createdAt: original.createdAt,
      items: [
        {
          staffName: "Anna",
          snapshot: withoutExportedTime(snapshot),
          previous: { export: previous, snapshot },
        },
      ],
    });
    await f.repo.transaction(scope, (tx) =>
      f.periodRepo.createExport(scope, { ...offset, offset: true }, tx)
    );
    expect((await s.period()).latestApproval.exportedBatchId).toBeNull();

    const [first, ...others] = f.clockify.entries.get("cu-anna")!;
    f.clockify.entries.set("cu-anna", [{ ...first, endAt: "2026-11-02T13:00:00.000Z" }, ...others]);
    await f.http("post", "/time/sources/clockify/sync");
    f.clockify.entries.set("cu-anna", [first, ...others]);
    await f.http("post", "/time/sources/clockify/sync");
    await approveMonth(s.annaId, month);
    const current = await s.period();
    expect(current.latestApproval).toMatchObject({ approvalVersion: 2, exportedBatchId: null });
    expect(
      (await f.periodRepo.exportedBatchIds(scope, [original.periods[0].snapshotId])).get(
        original.periods[0].snapshotId
      )
    ).toBe(original.id);
    expect((await exportMonth(s.annaId, month, 2)).status).toBe(201);
  });

  it("uses the covered approval's record attribution after a zone change", async () => {
    f.clockify.entries
      .get("cu-anna")!
      .push(entry("paid-old", "cu-anna", "2026-11-30T18:00:00.000Z", "2026-11-30T19:00:00.000Z"));
    await f.http("post", "/time/sources/clockify/sync");
    await approveMonth(s.annaId, "2026-11");
    const delivered = await exportMonth(s.annaId, "2026-11", 1);
    expect(delivered.status).toBe(201);

    const voided = await f.http("post", "/time/me/corrections", "staff", {
      kind: "void",
      recordId: "clockify:paid-old",
      reason: "Synthetic substitution",
    });
    const added = await f.http("post", "/time/me/corrections", "staff", {
      kind: "add",
      startAt: "2026-11-30T20:00:00.000Z",
      endAt: "2026-11-30T21:00:00.000Z",
      type: "REGULAR",
      reason: "Synthetic substitution",
    });
    for (const response of [voided, added]) {
      expect(response.status).toBe(201);
      expect((await s.decide(response.body.id)).status).toBe(201);
    }
    await approveMonth(s.annaId, "2026-11");
    expect((await s.exportOverview()).body.unchanged).toEqual([
      expect.objectContaining({
        snapshotId: `${s.annaId}:2026-11:v2`,
        exportedBatchId: delivered.body.id,
      }),
    ]);
    const tenantId = f.tenantA;
    const workspaceId = f.workspaceA;
    const key = `${s.annaId}:2026-11:v2`;
    const legacy = (await f.periodRepo.snapshot({ tenantId, workspaceId }, key))!;
    await prisma.extKv.update({
      where: {
        tenantId_moduleId_scope_key: {
          tenantId,
          moduleId: "time",
          scope: `workspace:${workspaceId}:snapshots`,
          key,
        },
      },
      data: { value: legacy },
    });
    await prisma.extKv.deleteMany({
      where: {
        tenantId,
        moduleId: "time",
        scope: { startsWith: `workspace:${workspaceId}:snapshot-record:` },
        key,
      },
    });
    f.setTimeZone("Asia/Tokyo");
    await approveMonth(s.annaId, "2026-12");
    const lookup = vi.spyOn(f.periodRepo, "snapshot");
    try {
      expect((await exportMonth(s.annaId, "2026-12", 1)).body.code).toBe("Time:ExportNotReady");
      expect(lookup.mock.calls.some(([, id]) => id === key)).toBe(true);
    } finally {
      lookup.mockRestore();
    }
    await approveMonth(s.annaId, "2026-11");
    const adjustment = await exportMonth(s.annaId, "2026-11", 3);
    expect(adjustment.status).toBe(201);
    expect(adjustment.body.lines).toContainEqual(
      expect.objectContaining({
        workDate: "2026-11-30",
        workedSeconds: -3600,
        adjustsBatchId: delivered.body.id,
      })
    );
    expect((await exportMonth(s.annaId, "2026-12", 1)).status).toBe(201);
  });

  it("waits for the original staff member's offset after a cross-zone relink", async () => {
    const ben = await f.createStaff("Ben");
    const link = (staffId: string, providerUserId: string | null) =>
      f.http("put", `/time/sources/links/${staffId}`, "manager", { providerUserId });
    expect((await link(ben.id, "cu-ben")).status).toBe(200);
    const unrelated = "2026-10";
    f.clockify.entries
      .get("cu-anna")!
      .push(entry("unrelated", "cu-anna", "2026-10-10T08:00:00.000Z", "2026-10-10T09:00:00.000Z"));
    f.clockify.entries.set("cu-ben", [
      entry("relinked", "cu-ben", "2026-11-30T23:30:00.000Z", "2026-12-01T00:30:00.000Z"),
    ]);
    await f.http("post", "/time/sources/clockify/sync", "manager", { month: "2026-12" });
    await approveMonth(s.annaId, unrelated);
    const earlier = await exportMonth(s.annaId, unrelated, 1);
    expect(earlier.status).toBe(201);
    await approveMonth(ben.id, "2026-12");
    const delivered = await exportMonth(ben.id, "2026-12", 1);
    expect(delivered.status).toBe(201);

    f.setTimeZone("UTC");
    expect((await link(ben.id, null)).status).toBe(200);
    expect((await link(s.annaId, "cu-ben")).status).toBe(200);
    await f.http("post", "/time/sources/clockify/sync", "manager", { month: "2026-11" });
    await approveMonth(s.annaId, "2026-11");
    const lookup = vi.spyOn(f.periodRepo, "snapshot");
    try {
      expect((await exportMonth(s.annaId, "2026-11", 1)).body.code).toBe("Time:ExportNotReady");
      expect(lookup.mock.calls.some(([, id]) => id === delivered.body.periods[0].snapshotId)).toBe(
        true
      );
      expect(lookup.mock.calls.some(([, id]) => id === earlier.body.periods[0].snapshotId)).toBe(
        false
      );
    } finally {
      lookup.mockRestore();
    }
    await approveMonth(ben.id, "2026-12");
    const offset = await exportMonth(ben.id, "2026-12", 2);
    expect(offset.status).toBe(201);
    expect(offset.body.totals.workedSeconds).toBe(-3600);
    expect((await exportMonth(s.annaId, "2026-11", 1)).status).toBe(201);
  });

  it("unblocks a 51-approval group through one offset and exports the updated hours once", async () => {
    const months = Array.from({ length: 51 }, (_, index) => addMonths("2022-01", index));
    const input = (revised: boolean) =>
      months.slice(0, -1).flatMap((month, index) => {
        const pair = [month, months[index + 1]];
        return pair.map((_, side) => {
          const target = revised ? 1 - side : side;
          const date = `${pair[target]}-${target === 0 ? "10" : "20"}`;
          return entry(
            `shift-${index}-${side}`,
            "cu-anna",
            `${date}T08:00:00.000Z`,
            `${date}T09:00:00.000Z`
          );
        });
      });
    f.clockify.entries.set("cu-anna", input(false));
    await f.http("post", "/time/sources/clockify/sync");
    let originalBatchId = "";
    for (const month of months) {
      await approveMonth(s.annaId, month);
      const exported = await exportMonth(s.annaId, month, 1);
      expect(exported.status).toBe(201);
      if (month === months[0]) {
        originalBatchId = exported.body.id;
      }
    }

    f.setTimeZone("UTC");
    f.clockify.entries.set("cu-anna", input(true));
    await f.http("post", "/time/sources/clockify/sync");
    for (const month of months) {
      await approveMonth(s.annaId, month);
    }
    const root = months[0];
    const blocked = await f.http("get", `/time/exports?month=${root}`);
    expect(blocked.body.notReady).toContainEqual(
      expect.objectContaining({
        staffId: s.annaId,
        offset: { snapshotId: `${s.annaId}:${root}:v2`, previousBatchId: originalBatchId },
      })
    );
    expect((await exportMonth(s.annaId, root, 2)).body.code).toBe("Time:ExportNotReady");
    const key = randomUUID();
    const offset = await exportMonth(s.annaId, root, 2, { offsetBatchId: originalBatchId }, key);
    expect(offset.status).toBe(201);
    expect(offset.body).toMatchObject({
      offset: true,
      timeZone: "Europe/Berlin",
      totals: { workedSeconds: -3600 },
    });
    expect(
      (await exportMonth(s.annaId, root, 2, { offsetBatchId: originalBatchId }, key)).body
    ).toEqual(offset.body);
    expect((await exportMonth(s.annaId, root, 2, { offsetBatchId: originalBatchId })).status).toBe(
      409
    );
    expect((await exportMonth(s.annaId, root, 2)).status).toBe(409);

    const group = await exportMonth(s.annaId, months[1], 2, {
      reconciliationSnapshotIds: months.slice(2).map((month) => `${s.annaId}:${month}:v2`),
    });
    expect(group.status).toBe(201);
    expect(group.body.relatedBatches).toHaveLength(49);
    const restored = await exportMonth(s.annaId, root, 2);
    expect(restored.status).toBe(201);
    expect(restored.body.lines).toEqual([
      expect.objectContaining({ workedSeconds: 3600, adjustsBatchId: offset.body.id }),
    ]);
    expect((await exportMonth(s.annaId, root, 2)).status).toBe(409);
  }, 120000);

  it.each([false, true])(
    "reconciles an originating month before delivery (same totals: %s)",
    async (replacement) => {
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
      const waiting = (await s.exportOverview()).body;
      expect(waiting.ready).toEqual([]);
      expect(waiting.notReady).toContainEqual(
        expect.objectContaining({
          staffId: s.annaId,
          status: "approved",
          blockedByMonths: ["2026-12"],
        })
      );
      expect((await s.createExport([novemberId])).body.code).toBe("Time:ExportNotReady");
      expect((await f.http("get", path)).body).toMatchObject({
        status: "changedAfterApproval",
        history: expect.arrayContaining([
          expect.objectContaining({ reasonCode: "timeZoneChanged" }),
        ]),
      });
      if (replacement) {
        f.clockify.entries
          .get("cu-anna")!
          .push(
            entry("replacement", "cu-anna", "2026-12-01T08:00:00.000Z", "2026-12-01T09:00:00.000Z")
          );
        expect(
          (await f.http("post", "/time/sources/clockify/sync", "manager", { month: "2026-12" }))
            .body.created
        ).toBe(1);
      }
      expect((await approveDecember()).status).toBe(200);
      if (replacement) {
        const overview = await f.http("get", "/time/exports?month=2026-12");
        expect(overview.body.ready).toContainEqual(
          expect.objectContaining({ attributionOnly: true })
        );
        expect(overview.body.unchanged).toEqual([]);
      }
      const offset = await exportDecember(2);
      expect(offset.status).toBe(201);
      expect(offset.body.totals).toMatchObject({
        workedSeconds: replacement ? 0 : -3600,
        lineCount: replacement ? 0 : 1,
      });
      expect((await s.createExport([novemberId])).status).toBe(201);
      const original = await f.http("get", `/time/exports/${delivered.body.id}/csv`);
      expect(original.text).toContain("Europe/Berlin");
    }
  );

  it("exports both sides of a mutual dependency atomically and replays the linked batches", async () => {
    const november = "2026-11";
    const december = "2026-12";
    const baseEntries = f.clockify.entries.get("cu-anna")!;
    const record = (id: string, month: string, day: string, end: string) =>
      entry(id, "cu-anna", `${month}-${day}T08:00:00.000Z`, `${month}-${day}T${end}:00:00.000Z`);
    const sync = (month: string) =>
      f.http("post", "/time/sources/clockify/sync", "manager", { month });
    const approvalId = (month: string, version: number) => `${s.annaId}:${month}:v${version}`;
    const approve = async (month: string) => {
      const path = `/time/periods/${s.annaId}/${month}`;
      const { body } = await f.http("get", path);
      expect(body.blockers).toEqual([]);
      expect(
        (
          await f.http("post", `${path}/approve`, "manager", {
            version: body.version,
            contentHash: body.contentHash,
            acknowledgedWarnings: [],
          })
        ).status
      ).toBe(200);
    };
    const exportMonth = (
      month: string,
      version: number,
      reconciliationSnapshotIds?: string[],
      key = randomUUID()
    ) =>
      f.http(
        "post",
        "/time/exports",
        "manager",
        {
          month,
          snapshotIds: [approvalId(month, version)],
          reconciliationSnapshotIds,
        },
        { key }
      );

    f.clockify.entries.set("cu-anna", [
      ...baseEntries,
      record("a", november, "30", "09"),
      record("b", december, "01", "10"),
    ]);
    expect((await sync(december)).body.created).toBe(2);
    for (const month of [november, december]) {
      await approve(month);
      expect((await exportMonth(month, 1)).status).toBe(201);
    }

    f.setTimeZone("UTC");
    f.clockify.entries.set("cu-anna", [
      ...baseEntries,
      record("a", december, "01", "09"),
      record("b", november, "30", "10"),
    ]);
    expect((await sync(november)).body.revised).toBe(2);
    await approve(november);
    expect((await exportMonth(november, 2)).body.code).toBe("Time:ExportNotReady");
    await approve(december);
    expect((await s.exportOverview()).body.ready).toContainEqual(
      expect.objectContaining({
        snapshotId: approvalId(november, 2),
        reconciliation: [{ snapshotId: approvalId(december, 2), month: december }],
      })
    );
    expect((await exportMonth(november, 2)).body.code).toBe("Time:ExportNotReady");
    expect((await exportMonth(november, 2, [approvalId(december, 1)])).body.code).toBe(
      "Time:ExportNotReady"
    );

    const realWrite = f.periodRepo.createExport.bind(f.periodRepo);
    const write = vi
      .spyOn(f.periodRepo, "createExport")
      .mockImplementation(async (scope, batch, tx) => {
        if (batch.month === december) {
          throw new Error("Synthetic companion batch failure");
        }
        await realWrite(scope, batch, tx);
      });
    const key = randomUUID();
    const companions = [approvalId(december, 2)];
    try {
      expect((await exportMonth(november, 2, companions, key)).status).toBe(500);
    } finally {
      write.mockRestore();
    }
    expect((await s.exportOverview()).body.batches).toHaveLength(1);
    const result = await exportMonth(november, 2, companions, key);
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      month: november,
      sequence: 2,
      totals: { workedSeconds: 3600 },
      relatedBatches: [{ month: december, sequence: 2 }],
    });
    const overview = await f.http("get", `/time/exports?month=${december}`);
    expect(overview.body.batches[0]).toMatchObject({
      id: result.body.relatedBatches[0].id,
      totals: { workedSeconds: -3600 },
      relatedBatches: [{ id: result.body.id, month: november, sequence: 2 }],
    });
    expect((await exportMonth(november, 2, companions, key)).body).toEqual(result.body);
    expect((await exportMonth(december, 2)).status).toBe(409);
  });
});
