import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";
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
