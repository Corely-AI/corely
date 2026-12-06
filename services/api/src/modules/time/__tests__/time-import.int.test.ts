import { afterEach, beforeAll, beforeEach, describe, expect, it, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { entry, timeFixture, timeTestDatabaseUrl, timeTestsEnabled } from "./time-fixture";

describe.skipIf(!timeTestsEnabled)(
  "Clockify import, replay, revisions and source management",
  () => {
    let prisma: PrismaService;
    let f: Awaited<ReturnType<typeof timeFixture>>;
    let annaId: string, benId: string;
    const API_KEY = "synthetic-clockify-key-0001";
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
      benId = (await f.createStaff("Ben")).id;
      f.clockify.users = [
        { id: "cu-anna", name: "Anna Synthetic", email: null, status: "ACTIVE" },
        { id: "cu-ben", name: "Ben Synthetic", email: null, status: "ACTIVE" },
      ];
      f.clockify.entries.set("cu-anna", [
        entry("e1", "cu-anna", "2026-11-02T07:00:00.000Z", "2026-11-02T11:00:00.000Z"),
        entry("e2", "cu-anna", "2026-11-02T11:00:00.000Z", "2026-11-02T11:30:00.000Z", "BREAK"),
        entry("e3", "cu-anna", "2026-11-02T11:30:00.000Z", "2026-11-02T15:30:00.000Z"),
      ]);
      f.clockify.entries.set("cu-ben", [
        entry("b1", "cu-ben", "2026-10-30T08:00:00.000Z", "2026-10-30T16:00:00.000Z"),
      ]);
    });
    afterEach(async () => {
      await f?.cleanup();
    });
    const connect = async () => {
      const saved = await f.http("put", "/time/sources/clockify", "manager", {
        clockifyWorkspaceId: "cws000000000000000000001",
        region: "euc1",
        apiKey: API_KEY,
      });
      expect(saved.status).toBe(200);
      for (const [staffId, providerUserId] of [
        [annaId, "cu-anna"],
        [benId, "cu-ben"],
      ]) {
        const linked = await f.http("put", `/time/sources/links/${staffId}`, "manager", {
          providerUserId,
          providerUserName: "Synthetic",
        });
        expect(linked.status).toBe(200);
      }
      return saved.body;
    };

    it("stores the key encrypted and write-only, and links staff explicitly", async () => {
      const connection = await connect();
      expect(connection).toMatchObject({ status: "active", region: "euc1", hasSecret: true });
      expect(JSON.stringify(connection)).not.toContain(API_KEY);
      const row = await prisma.integrationConnection.findFirstOrThrow({
        where: { tenantId: f.tenantA, kind: "CLOCKIFY" },
      });
      expect(row.secretEncrypted).toBeTruthy();
      expect(row.secretEncrypted).not.toContain(API_KEY);
      const view = await f.http("get", "/time/sources");
      expect(JSON.stringify(view.body)).not.toContain(API_KEY);
      expect(
        view.body.staff.map(
          (item: { link: { providerUserId: string } }) => item.link?.providerUserId
        )
      ).toEqual(["cu-anna", "cu-ben"]);
      // A provider user can be linked to one staff member only; no automatic matching exists.
      const duplicate = await f.http("put", `/time/sources/links/${benId}`, "manager", {
        providerUserId: "cu-anna",
      });
      expect(duplicate.status).toBe(409);
      const users = await f.http("get", "/time/sources/clockify/users");
      expect(users.body).toMatchObject({
        error: null,
        items: [{ id: "cu-anna" }, { id: "cu-ben" }],
      });
      expect((await f.http("post", "/time/sources/clockify/test")).body).toEqual({
        ok: true,
        error: null,
        userCount: 2,
      });
      // Updating without a key keeps the stored secret.
      const updated = await f.http("put", "/time/sources/clockify", "manager", {
        clockifyWorkspaceId: "cws000000000000000000001",
        region: "global",
      });
      expect(updated.body).toMatchObject({ id: connection.id, region: "global", hasSecret: true });
    });

    it("imports idempotently, revises changed entries and marks removals in the read window", async () => {
      await connect();
      const key = randomUUID();
      const first = await f.http("post", "/time/sources/clockify/sync", "manager", {}, { key });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        status: "completed",
        created: 4,
        usersRead: 2,
        windowFrom: "2026-09-30T22:00:00.000Z",
        windowTo: "2026-11-30T23:00:00.000Z",
      });
      expect(await f.kvRecords()).toBe(4);
      // Replaying the same request returns the stored result and creates nothing.
      const replay = await f.http("post", "/time/sources/clockify/sync", "manager", {}, { key });
      expect(replay.body).toEqual(first.body);
      const again = await f.http("post", "/time/sources/clockify/sync");
      expect(again.body).toMatchObject({ created: 0, unchanged: 4, revised: 0 });
      expect(await f.kvRecords()).toBe(4);

      f.clockify.entries.set("cu-anna", [
        entry("e1", "cu-anna", "2026-11-02T07:00:00.000Z", "2026-11-02T11:15:00.000Z"),
        entry("e2", "cu-anna", "2026-11-02T11:15:00.000Z", "2026-11-02T11:30:00.000Z", "BREAK"),
      ]);
      const changed = await f.http("post", "/time/sources/clockify/sync");
      expect(changed.body).toMatchObject({ revised: 2, removed: 1, unchanged: 1, created: 0 });
      const month = await f.http("get", `/time/staff/${annaId}?month=2026-11`);
      expect(month.status).toBe(200);
      const records = month.body.days[0].records;
      expect(
        records.map((r: { source: { providerEntryId: string }; flags: string[] }) => [
          r.source.providerEntryId,
          r.flags,
        ])
      ).toEqual([
        ["e1", []],
        // With e3 removed, the break now ends after the last remaining work interval.
        ["e2", ["breakOutsideWork"]],
        ["e3", ["removedAtSource"]],
      ]);
      expect(records[0].sourceHistory.map((rev: { endAt: string }) => rev.endAt)).toEqual([
        "2026-11-02T11:00:00.000Z",
        "2026-11-02T11:15:00.000Z",
      ]);
      expect(month.body).toMatchObject({ workedSeconds: 4.25 * 3600, breakSeconds: 15 * 60 });
      expect(month.body.freshness).toMatchObject({
        connectionStatus: "active",
        partial: false,
        lastError: null,
        lastSuccessfulSyncAt: "2026-11-20T12:00:00.000Z",
      });
      expect(
        await prisma.outboxEvent.count({
          where: { tenantId: f.tenantA, eventType: "time.records.synced" },
        })
      ).toBe(2);
    });

    it("allows one sync at a time without duplicating records", async () => {
      await connect();
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      f.clockify.beforeEntries = async () => {
        entered.resolve();
        await release.promise;
      };
      const syncing = f.http("post", "/time/sources/clockify/sync").then((response) => response);
      try {
        await entered.promise;
        expect((await f.http("post", "/time/sources/clockify/sync")).status).toBe(409);
      } finally {
        f.clockify.beforeEntries = undefined;
        release.resolve();
        expect((await syncing).status).toBe(200);
      }
      expect(await f.kvRecords()).toBe(4);
      const next = await f.http("post", "/time/sources/clockify/sync");
      expect(next.body).toMatchObject({ status: "completed", unchanged: 4, created: 0 });
    });

    it("marks a revoked key invalid and keeps imported records; rate limits are partial", async () => {
      await connect();
      await f.http("post", "/time/sources/clockify/sync");
      f.setNow("2026-11-21T12:00:00.000Z");
      // Links are read in staff ID order; rate-limit the second one so the first is applied.
      const second = [annaId, benId].sort()[1] === annaId ? "cu-anna" : "cu-ben";
      f.clockify.failures.set(second, "rate_limited");
      const partial = await f.http("post", "/time/sources/clockify/sync");
      expect(partial.body).toMatchObject({
        status: "partial",
        error: "rate_limited",
        usersRead: 1,
        usersSkipped: 1,
      });
      let view = await f.http("get", "/time/sources");
      expect(view.body.freshness).toMatchObject({
        partial: true,
        lastError: "rate_limited",
        lastSuccessfulSyncAt: "2026-11-20T12:00:00.000Z",
        lastAttemptAt: "2026-11-21T12:00:00.000Z",
      });
      f.clockify.failures.clear();
      f.clockify.failures.set("*", "auth");
      const revoked = await f.http("post", "/time/sources/clockify/sync");
      expect(revoked.body).toMatchObject({
        status: "failed",
        error: "auth",
        usersRead: 0,
        removed: 0,
      });
      view = await f.http("get", "/time/sources");
      expect(view.body.connection.status).toBe("invalid");
      expect(view.body.freshness.connectionStatus).toBe("invalid");
      expect(await f.kvRecords()).toBe(4);
      const calls = f.clockify.entryCalls;
      const stopped = await f.http("post", "/time/sources/clockify/sync");
      expect(stopped.body).toMatchObject({ status: "failed", error: "auth" });
      expect(f.clockify.entryCalls).toBe(calls);
      expect((await f.http("post", "/time/sources/clockify/test")).body).toMatchObject({
        ok: false,
        error: "auth",
      });
      // A new key re-activates the connection.
      f.clockify.failures.clear();
      const fixed = await f.http("put", "/time/sources/clockify", "manager", {
        clockifyWorkspaceId: "cws000000000000000000001",
        region: "euc1",
        apiKey: "synthetic-clockify-key-0002",
      });
      expect(fixed.body.status).toBe("active");
      expect((await f.http("post", "/time/sources/clockify/sync")).body.status).toBe("completed");
      expect(f.clockify.lastEntryCredentials?.apiKey).toBe("synthetic-clockify-key-0002");
    });

    it("denies source management without permission and across tenants and workspaces", async () => {
      await connect();
      for (const [method, path] of [
        ["get", "/time/sources"],
        ["put", "/time/sources/clockify"],
        ["post", "/time/sources/clockify/sync"],
        ["get", "/time/sources/clockify/users"],
        ["put", `/time/sources/links/${annaId}`],
      ] as const) {
        const response = await f.http(method, path, "staff", {
          providerUserId: null,
          region: "euc1",
          clockifyWorkspaceId: "x",
        });
        expect(response.status).toBe(403);
      }
      // The other tenant cannot reach workspace A, and its own workspace sees nothing of A.
      expect((await f.http("get", "/time/sources", "outsider")).status).toBe(403);
      const foreign = await f.http("get", "/time/sources", "outsider", undefined, {
        workspace: f.workspaceB,
      });
      expect(foreign.status).toBe(200);
      expect(foreign.body.connection).toBeNull();
      expect(
        (
          await f.http(
            "put",
            `/time/sources/links/${annaId}`,
            "outsider",
            { providerUserId: "cu-anna" },
            { workspace: f.workspaceB }
          )
        ).status
      ).toBe(404);
      // Another workspace of the same tenant has its own (empty) source.
      const sibling = await f.http("get", "/time/sources", "manager", undefined, {
        workspace: f.workspaceA2,
      });
      expect(sibling.body.connection).toBeNull();
      // Revoking the grant takes effect on the next command.
      await prisma.rolePermissionGrant.updateMany({
        where: { tenantId: f.tenantA, roleId: f.managerRole, permissionKey: "time.sources.manage" },
        data: { effect: "DENY" },
      });
      expect((await f.http("post", "/time/sources/clockify/sync")).status).toBe(403);
    });
  }
);
