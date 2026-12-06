import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";

type MonthRecord = {
  id: string;
  flags: string[];
  source: { providerEntryId: string } | null;
  sourceHistory: Array<{ startAt: string }>;
};
const recordsOf = (body: { days: Array<{ records: MonthRecord[] }> }) =>
  body.days.flatMap((day) => day.records);

describe.skipIf(!timeTestsEnabled)("Clockify source safety: reads, links and replays", () => {
  let prisma: PrismaService;
  let f: Awaited<ReturnType<typeof timeFixture>>;
  let annaId: string;
  const saveKey = (apiKey: string, key: string) =>
    f.http(
      "put",
      "/time/sources/clockify",
      "manager",
      { clockifyWorkspaceId: "cws000000000000000000001", region: "euc1", apiKey },
      { key }
    );
  const link = (providerUserId: string | null) =>
    f.http("put", `/time/sources/links/${annaId}`, "manager", { providerUserId });
  const sync = () => f.http("post", "/time/sources/clockify/sync");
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
    f.clockify.entries.set("cu-anna", [
      entry("e1", "cu-anna", "2026-11-02T07:00:00.000Z", "2026-11-02T11:00:00.000Z"),
      entry("e2", "cu-anna", "2026-11-03T07:00:00.000Z", "2026-11-03T11:00:00.000Z"),
      entry("e3", "cu-anna", "2026-11-04T07:00:00.000Z", "2026-11-04T11:00:00.000Z"),
    ]);
    expect((await saveKey("synthetic-clockify-key-0001", randomUUID())).status).toBe(200);
    expect((await link("cu-anna")).status).toBe(200);
  });
  afterEach(async () => {
    await f?.cleanup();
  });

  it("treats entries returned as unsupported as seen, and removes nothing after a partial read", async () => {
    expect((await sync()).body).toMatchObject({ status: "completed", created: 3 });
    // e2 is still in Clockify but can no longer be mapped; only e3 is really gone.
    f.clockify.entries.set("cu-anna", [
      entry("e1", "cu-anna", "2026-11-02T07:00:00.000Z", "2026-11-02T11:00:00.000Z"),
    ]);
    f.clockify.unsupportedIds.set("cu-anna", ["e2"]);
    expect((await sync()).body).toMatchObject({
      status: "completed",
      removed: 1,
      unsupported: 1,
      unchanged: 1,
    });
    let month = await f.http("get", `/time/staff/${annaId}?month=2026-11`);
    expect(
      recordsOf(month.body).map((record) => [record.source?.providerEntryId, record.flags])
    ).toEqual([
      ["e1", []],
      ["e2", []],
      ["e3", ["removedAtSource"]],
    ]);

    // A read that stopped early (page cap) is partial and never marks anything removed.
    f.clockify.unsupportedIds.clear();
    f.clockify.entries.set("cu-anna", []);
    f.clockify.incomplete.add("cu-anna");
    expect((await sync()).body).toMatchObject({ status: "partial", removed: 0, error: null });
    month = await f.http("get", `/time/staff/${annaId}?month=2026-11`);
    expect(month.body.freshness).toMatchObject({ partial: true });
    expect(recordsOf(month.body).map((record) => record.flags)).toEqual([
      [],
      [],
      ["removedAtSource"],
    ]);
  });

  it("revises an entry moved into the read window and bounds month views", async () => {
    // An earlier sync stored an August entry; the current window starts on 1 October.
    f.setNow("2026-08-20T12:00:00.000Z");
    f.clockify.entries.set("cu-anna", [
      entry("old", "cu-anna", "2026-08-03T07:00:00.000Z", "2026-08-03T11:00:00.000Z"),
      entry("aug", "cu-anna", "2026-08-04T07:00:00.000Z", "2026-08-04T11:00:00.000Z"),
    ]);
    expect((await sync()).body).toMatchObject({ created: 2 });
    f.setNow("2026-11-20T12:00:00.000Z");
    f.clockify.entries.set("cu-anna", [
      entry("old", "cu-anna", "2026-11-05T07:00:00.000Z", "2026-11-05T11:00:00.000Z"),
    ]);
    // The moved entry is revised (not duplicated); the August entry outside the window is
    // neither rewritten nor marked removed.
    expect((await sync()).body).toMatchObject({ created: 0, revised: 1, removed: 0 });
    const november = recordsOf((await f.http("get", `/time/staff/${annaId}?month=2026-11`)).body);
    expect(november.map((record) => record.id)).toEqual(["clockify:old"]);
    expect(november[0].sourceHistory.map((revision) => revision.startAt)).toEqual([
      "2026-08-03T07:00:00.000Z",
      "2026-11-05T07:00:00.000Z",
    ]);
    const august = recordsOf((await f.http("get", `/time/staff/${annaId}?month=2026-08`)).body);
    expect(august.map((record) => [record.id, record.flags])).toEqual([["clockify:aug", []]]);
  });

  it("shows a record moved into the month by an approved correction", async () => {
    f.clockify.entries.set("cu-anna", [
      entry("oct", "cu-anna", "2026-10-20T07:00:00.000Z", "2026-10-20T11:00:00.000Z"),
    ]);
    await sync();
    const requested = await f.http("post", "/time/me/corrections", "staff", {
      kind: "adjust",
      recordId: "clockify:oct",
      startAt: "2026-11-06T07:00:00.000Z",
      endAt: "2026-11-06T11:00:00.000Z",
      type: "REGULAR",
      reason: "Synthetic: logged on the wrong day",
    });
    expect(requested.status).toBe(201);
    await f.http("post", `/time/corrections/${requested.body.id}/decision`, "manager", {
      decision: "approve",
      version: 1,
    });
    const november = await f.http("get", "/time/me?month=2026-11", "staff");
    expect(recordsOf(november.body).map((record) => record.id)).toEqual(["clockify:oct"]);
    expect(november.body.workedSeconds).toBe(4 * 3600);
    expect((await f.http("get", "/time/me?month=2026-10", "staff")).body.workedSeconds).toBe(0);
  });

  it("blocks relinking or unlinking while corrections on linked records are pending or approved", async () => {
    await sync();
    const request = (recordId: string) =>
      f.http("post", "/time/me/corrections", "staff", {
        kind: "void",
        recordId,
        reason: "Synthetic: duplicate entry",
      });
    const decide = (id: string, decision: "approve" | "reject") =>
      f.http("post", `/time/corrections/${id}/decision`, "manager", { decision, version: 1 });
    const pending = await request("clockify:e1");
    expect(pending.status).toBe(201);
    expect((await link("cu-other")).status).toBe(409);
    expect((await link(null)).status).toBe(409);
    // Re-saving the same Clockify user is not a relink.
    expect((await link("cu-anna")).status).toBe(200);
    expect((await decide(pending.body.id, "reject")).status).toBe(201);
    expect((await link(null)).status).toBe(200);
    expect((await link("cu-anna")).status).toBe(200);

    const approved = await request("clockify:e2");
    expect((await decide(approved.body.id, "approve")).status).toBe(201);
    expect((await link("cu-other")).status).toBe(409);
    expect((await link(null)).status).toBe(409);
    const view = await f.http("get", "/time/sources");
    expect(view.body.staff[0].link).toMatchObject({ providerUserId: "cu-anna" });
  });

  it("protects a correction requested after unlinking against a first link on another staff profile", async () => {
    await sync();
    expect((await link(null)).status).toBe(200);
    expect(
      (
        await f.http("post", "/time/me/corrections", "staff", {
          kind: "void",
          recordId: "clockify:e1",
          reason: "Synthetic duplicate",
        })
      ).status
    ).toBe(201);
    const other = await f.createStaff("Casey");
    expect(
      (
        await f.http("put", `/time/sources/links/${other.id}`, "manager", {
          providerUserId: "cu-anna",
        })
      ).status
    ).toBe(409);
  });

  it("keeps historical records and their corrections isolated when a new source reuses a user", async () => {
    await sync();
    const request = (recordId: string) =>
      f.http("post", "/time/me/corrections", "staff", {
        kind: "void",
        recordId,
        reason: "Synthetic duplicate",
      });
    const first = await request("clockify:e1");
    expect(first.status).toBe(201);
    expect(
      (
        await f.http("post", `/time/corrections/${first.body.id}/decision`, "manager", {
          decision: "approve",
          version: 1,
        })
      ).status
    ).toBe(201);
    expect(
      (
        await f.http("put", "/time/sources/clockify", "manager", {
          clockifyWorkspaceId: "cws000000000000000000002",
          region: "euc1",
        })
      ).status
    ).toBe(200);
    expect((await link(null)).status).toBe(200);
    const other = await f.createStaff("Casey");
    expect(
      (
        await f.http("put", `/time/sources/links/${other.id}`, "manager", {
          providerUserId: "cu-anna",
        })
      ).status
    ).toBe(200);
    expect((await request("clockify:e2")).status).toBe(201);

    f.clockify.entries.set("cu-anna", [
      entry("new", "cu-anna", "2026-11-02T07:00:00.000Z", "2026-11-02T11:00:00.000Z"),
    ]);
    expect((await sync()).body).toMatchObject({ status: "completed", created: 1, removed: 0 });
    const historical = await f.http("get", "/time/me?month=2026-11", "staff");
    expect(
      recordsOf(historical.body).find((record) => record.id === "clockify:e2")?.flags
    ).not.toContain("removedAtSource");
    const current = await f.http("get", `/time/staff/${other.id}?month=2026-11`);
    expect(recordsOf(current.body).map((record) => record.id)).toEqual(["clockify:new"]);
  });

  it("discards a provider read if the source switches mid-sync", async () => {
    const entered = Promise.withResolvers<void>();
    const continueRead = Promise.withResolvers<void>();
    f.clockify.beforeEntries = async () => {
      entered.resolve();
      await continueRead.promise;
    };
    const syncing = sync().then((result) => result);
    try {
      await entered.promise;
      expect(
        (
          await f.http("put", "/time/sources/clockify", "manager", {
            clockifyWorkspaceId: "cws000000000000000000002",
            region: "euc1",
          })
        ).status
      ).toBe(200);
    } finally {
      f.clockify.beforeEntries = undefined;
      continueRead.resolve();
    }
    expect((await syncing).status).toBe(409);
    expect(await f.kvRecords()).toBe(0);
    expect((await sync()).body.status).toBe("completed");
  });

  it("bounds a sync window for years below 100", async () => {
    const response = await f.http("post", "/time/sources/clockify/sync", "manager", {
      month: "0099-01",
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "completed",
      windowFrom: expect.stringMatching(/^0098-12-31/),
    });
  });

  it("defaults month views to the current month in the workspace time zone", async () => {
    // 23:30 UTC on 30 November is already 1 December in Europe/Berlin.
    f.setNow("2026-11-30T23:30:00.000Z");
    expect((await f.http("get", "/time/me", "staff")).body.month).toBe("2026-12");
    expect((await f.http("get", "/time/staff")).body.month).toBe("2026-12");
    expect((await f.http("get", `/time/staff/${annaId}`)).body.month).toBe("2026-12");
  });

  it("rejects a replayed connection save that carries a different API key", async () => {
    const key = randomUUID();
    const first = await saveKey("synthetic-clockify-key-0002", key);
    expect(first.status).toBe(200);
    expect((await saveKey("synthetic-clockify-key-0002", key)).body).toEqual(first.body);
    const changed = await saveKey("synthetic-clockify-key-0003", key);
    expect(changed.status).toBe(409);
    expect((await f.http("post", "/time/sources/clockify/test")).body.ok).toBe(true);
    expect(f.clockify.lastUserCredentials?.apiKey).toBe("synthetic-clockify-key-0002");
    const stored = await prisma.extKv.findMany({
      where: { tenantId: f.tenantA, moduleId: "time" },
    });
    expect(JSON.stringify(stored)).not.toContain("synthetic-clockify-key-000");
  });
});
