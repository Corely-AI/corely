import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { retryWriteConflict, shiftsTestDatabase, type ShiftsFixture } from "./shifts-fixture";
import { useShiftsHttpHarness } from "./shifts-http-harness";

const url = shiftsTestDatabase();

describe.skipIf(!url)(
  "Shifts access and isolation against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    const h = useShiftsHttpHarness(url);
    const { send, createPeriod, shift } = h;
    let f: ShiftsFixture;
    beforeAll(() => {
      f = h.f;
    });

    it("separates read, manage and publish permissions on the server", async () => {
      const period = await createPeriod();
      expect((await send("get", "/periods", { actor: "viewer" })).body.access).toEqual({
        canManage: false,
        canPublish: false,
      });
      expect((await send("get", `/periods/${period.id}`, { actor: "viewer" })).status).toBe(200);
      expect(
        (
          await send("post", "/periods", {
            actor: "viewer",
            body: { name: "x", timezone: "UTC", startDate: "2026-12-01", endDate: "2026-12-01" },
          })
        ).status
      ).toBe(403);
      expect(
        (
          await send("post", `/periods/${period.id}/shifts`, {
            actor: "viewer",
            body: { version: 1, shift: shift() },
          })
        ).status
      ).toBe(403);
      expect(
        (
          await send("post", `/periods/${period.id}/publish`, {
            actor: "viewer",
            body: { version: 1 },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await send("post", `/periods/${period.id}/shifts`, {
            actor: "planner",
            body: { version: 1, shift: shift() },
          })
        ).status
      ).toBe(201);
      expect(
        (
          await send("post", `/periods/${period.id}/publish`, {
            actor: "planner",
            body: { version: 2 },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await send("post", `/periods/${period.id}/shifts`, {
            actor: "publisher",
            body: { version: 2, shift: shift() },
          })
        ).status
      ).toBe(403);
      expect(
        (
          await send("post", `/periods/${period.id}/publish`, {
            actor: "publisher",
            body: { version: 2 },
          })
        ).status
      ).toBe(201);

      for (const path of [
        "/periods",
        `/periods/${period.id}`,
        `/periods/${period.id}/publications`,
        "/templates",
        "/staff",
      ]) {
        expect((await send("get", path, { actor: "staff" })).status).toBe(403);
      }
    });

    it("denies access while Shifts is disabled and keeps its People dependency", async () => {
      const period = await createPeriod();
      const check = async (expected: number) => {
        expect((await send("get", "/periods")).status).toBe(expected);
        expect((await send("get", `/periods/${period.id}`)).status).toBe(expected);
      };
      await retryWriteConflict(() =>
        f.entitlementService.updateAppEnablement(f.tenantA, "shifts", false, f.users.manager)
      );
      try {
        await check(403);
        expect(
          (await send("post", `/periods/${period.id}/publish`, { body: { version: 1 } })).status
        ).toBe(403);
      } finally {
        await retryWriteConflict(() =>
          f.entitlementService.updateAppEnablement(f.tenantA, "shifts", true, f.users.manager)
        );
      }
      await check(200);
      // The manifest dependency keeps People enabled while Shifts depends on it.
      await expect(
        retryWriteConflict(() =>
          f.entitlementService.updateAppEnablement(f.tenantA, "people", false, f.users.manager)
        )
      ).rejects.toThrow(/dependent apps are enabled: shifts/);
      const scope = { tenantId: f.tenantA, actorUserId: f.users.manager, appId: "shifts" };
      await retryWriteConflict(() => f.disableApp.execute(scope));
      try {
        await check(403);
      } finally {
        await retryWriteConflict(() => f.enableApp.execute(scope));
      }
      await check(200);
    });

    it("isolates tenants and workspaces", async () => {
      const period = await createPeriod();
      // Same tenant, other workspace: the record does not exist there.
      expect(
        (await send("get", `/periods/${period.id}`, { workspaceId: f.workspaceA2 })).status
      ).toBe(404);
      expect(
        (
          await send("post", `/periods/${period.id}/shifts`, {
            workspaceId: f.workspaceA2,
            body: { version: 1, shift: shift() },
          })
        ).status
      ).toBe(404);
      // Other tenant with full permissions cannot see or change it.
      expect((await send("get", `/periods/${period.id}`, { actor: "outsider" })).status).toBe(404);
      expect(
        (
          await send("post", `/periods/${period.id}/publish`, {
            actor: "outsider",
            body: { version: 1 },
          })
        ).status
      ).toBe(404);
      expect(
        (await send("get", "/periods?status=ALL", { actor: "outsider" })).body.items.some(
          (item: { id: string }) => item.id === period.id
        )
      ).toBe(false);
      // A foreign workspace header the user is not a member of is refused by the auth guard.
      expect(
        (await send("get", "/periods", { actor: "outsider", workspaceId: f.workspaceA })).status
      ).toBe(403);
      // The same idempotency key in another workspace does not replay this workspace's command.
      const key = randomUUID();
      const body = {
        name: "Isolated",
        timezone: "Europe/Berlin",
        startDate: "2026-12-14",
        endDate: "2026-12-14",
      };
      const a = await send("post", "/periods", { body, key });
      const a2 = await send("post", "/periods", { body, key, workspaceId: f.workspaceA2 });
      expect(a2.status).toBe(201);
      expect(a2.body.id).not.toBe(a.body.id);
    });
  }
);
