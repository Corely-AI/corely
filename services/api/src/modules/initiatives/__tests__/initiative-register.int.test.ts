import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { InitiativeView } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import {
  initiativesFixture,
  initiativesTestDatabase,
  type InitiativesFixture,
} from "./initiatives-fixture";

const url = initiativesTestDatabase();

describe.skipIf(!url)(
  "Initiative register against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    let prisma: PrismaService;
    let f: InitiativesFixture;
    let owner: string;
    let member: string;
    const input = (overrides: object = {}) => ({
      name: "Move the studio",
      ownerStaffId: owner,
      memberStaffIds: [member],
      targetDate: "2027-06-30",
      ...overrides,
    });
    /** The editable fields of a view at its version, as the edit form sends them. */
    const edit = (view: InitiativeView, overrides: object = {}) => ({
      version: view.version,
      name: view.name,
      description: view.description,
      ownerStaffId: view.ownerStaffId,
      memberStaffIds: view.memberStaffIds,
      startDate: view.startDate,
      targetDate: view.targetDate,
      status: view.status,
      ...overrides,
    });

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await initiativesFixture(prisma);
      owner = await f.addStaff("Olivia Owner");
      member = await f.addStaff("Mila Member", { accountId: f.users.member });
    });
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    it("creates, edits, completes, reopens and archives an initiative with its history", async () => {
      const created = await f.create(input({ description: "Lease ends in summer" }));
      expect(created).toMatchObject({
        version: 1,
        status: "PLANNED",
        owner: { staffId: owner, displayName: "Olivia Owner", archived: false },
        members: [{ staffId: member, displayName: "Mila Member", archived: false }],
        access: { canManage: true },
      });
      const updated = await f.send("patch", `/${created.id}`, {
        body: edit(created, { status: "ACTIVE", startDate: "2027-01-10", memberStaffIds: [] }),
      });
      expect(updated.status).toBe(200);
      const path = `/${created.id}`;
      const completed = await f.send("post", `${path}/complete`, { body: { version: 2 } });
      expect(completed.body).toMatchObject({ status: "COMPLETED", version: 3 });
      const blocked = await f.send("patch", path, {
        body: edit(completed.body, { status: "ACTIVE" }),
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe("Initiatives:INITIATIVE_COMPLETED");
      await f.send("post", `${path}/reopen`, { body: { version: 3 } });
      const archived = await f.send("post", `${path}/archive`, { body: { version: 4 } });
      expect(archived.body).toMatchObject({ version: 5, status: "ACTIVE" });
      expect(archived.body.archivedAt).not.toBeNull();

      const active = await f.send("get", "?q=studio");
      expect(active.body.items.map((item: { id: string }) => item.id)).not.toContain(created.id);
      const kept = await f.send("get", "?archived=archived");
      expect(kept.body.items.map((item: { id: string }) => item.id)).toContain(created.id);

      const history = await f.send("get", `${path}/history`);
      expect(history.body.items.map((entry: { kind: string }) => entry.kind)).toEqual([
        "ARCHIVED",
        "REOPENED",
        "COMPLETED",
        "UPDATED",
        "CREATED",
      ]);
      expect(history.body.items[3]).toMatchObject({
        membersRemoved: [member],
        changes: [
          { field: "startDate", from: null, to: "2027-01-10" },
          { field: "status", from: "PLANNED", to: "ACTIVE" },
        ],
      });
      expect(history.body.people).toEqual(
        expect.arrayContaining([expect.objectContaining({ displayName: "Mila Member" })])
      );
      const restored = await f.send("post", `${path}/restore`, { body: { version: 5 } });
      expect(restored.body).toMatchObject({ version: 6, archivedAt: null });

      const audits = await prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, entityId: created.id },
      });
      expect(audits).toHaveLength(6);
      expect(JSON.stringify(audits)).not.toContain("Lease ends");
    });

    it("shows an initiative to its members and managers only", async () => {
      const visible = await f.create(input({ name: "Visible to Mila" }));
      const hidden = await f.create(input({ name: "Hidden from Mila", memberStaffIds: [] }));
      const list = await f.send("get", "?pageSize=100", { actor: "member" });
      const names = list.body.items.map((item: { name: string }) => item.name);
      expect(names).toContain("Visible to Mila");
      expect(names).not.toContain("Hidden from Mila");
      expect(list.body.total).toBe(names.length);
      expect(list.body.access).toEqual({ canManage: false });
      expect((await f.send("get", `/${visible.id}`, { actor: "member" })).status).toBe(200);
      for (const path of [`/${hidden.id}`, `/${hidden.id}/history`]) {
        expect((await f.send("get", path, { actor: "member" })).status).toBe(404);
      }
      const stranger = await f.send("get", "", { actor: "stranger" });
      expect(stranger.body).toMatchObject({ items: [], total: 0 });
      expect((await f.send("get", `/${visible.id}`, { actor: "stranger" })).status).toBe(404);

      // Removing the member ends access at the next request.
      await f.send("patch", `/${visible.id}`, { body: edit(visible, { memberStaffIds: [] }) });
      expect((await f.send("get", `/${visible.id}`, { actor: "member" })).status).toBe(404);
    });

    it("refuses every command and the staff list without the manage permission", async () => {
      const initiative = await f.create(input());
      for (const actor of ["member", "stranger", "writerOnly", "bystander"] as const) {
        expect((await f.send("post", "", { actor, body: input() })).status).toBe(403);
        expect(
          (await f.send("patch", `/${initiative.id}`, { actor, body: edit(initiative) })).status
        ).toBe(403);
        for (const command of ["complete", "reopen", "archive", "restore"]) {
          const response = await f.send("post", `/${initiative.id}/${command}`, {
            actor,
            body: { version: 1 },
          });
          expect(response.status).toBe(403);
        }
        expect((await f.send("get", "/staff-options", { actor })).status).toBe(403);
      }
      for (const actor of ["writerOnly", "bystander"] as const) {
        expect((await f.send("get", "", { actor })).status).toBe(403);
      }
      expect((await f.send("get", `/${initiative.id}`)).body.version).toBe(1);
    });

    it("rejects reads and writes from another workspace or tenant", async () => {
      const initiative = await f.create(input());
      for (const options of [{ workspaceId: f.workspaceA2 }, { actor: "outsider" as const }]) {
        expect((await f.send("get", `/${initiative.id}`, options)).status).toBe(404);
        expect(
          (await f.send("patch", `/${initiative.id}`, { ...options, body: edit(initiative) }))
            .status
        ).toBe(404);
        expect(
          (await f.send("post", `/${initiative.id}/archive`, { ...options, body: { version: 1 } }))
            .status
        ).toBe(404);
        const list = await f.send("get", "", options);
        expect(list.body.total).toBe(0);
        // Staff of workspace A cannot be used elsewhere either.
        const foreign = await f.send("post", "", { ...options, body: input() });
        expect(foreign.status).toBe(400);
        expect(foreign.body.code).toBe("Initiatives:STAFF_UNAVAILABLE");
      }
      expect(
        (await f.send("get", "", { actor: "outsider", workspaceId: f.workspaceA })).status
      ).toBe(403);
    });

    it("accepts one of several concurrent edits and reports the others as conflicts", async () => {
      const initiative = await f.create(input());
      const responses = await Promise.all(
        ["One", "Two", "Three", "Four"].map((name) =>
          f.send("patch", `/${initiative.id}`, { body: edit(initiative, { name }) })
        )
      );
      expect(responses.map((response) => response.status).sort()).toEqual([200, 409, 409, 409]);
      for (const response of responses.filter(({ status }) => status === 409)) {
        expect(response.body.code).toBe("Initiatives:STALE_VERSION");
      }
      const winner = responses.find(({ status }) => status === 200);
      const saved = await f.send("get", `/${initiative.id}`);
      expect(saved.body).toMatchObject({ version: 2, name: winner?.body.name });
    });

    it("replays a retried command and rejects a reused key", async () => {
      const key = randomUUID();
      const body = input({ name: "Created once" });
      const first = await f.create(body, { key });
      expect((await f.create(body, { key })).id).toBe(first.id);
      const reused = await f.send("post", "", { key, body: input({ name: "Another" }) });
      expect(reused.status).toBe(409);
      expect(reused.body.code).toBe("Initiatives:IDEMPOTENCY_KEY_REUSED");
      expect((await f.send("get", "?q=created once")).body.total).toBe(1);
    });

    it("rolls back the record, history and replay when the audit write fails", async () => {
      const key = randomUUID();
      const body = input({ name: "Rolled back" });
      f.failNextAuditWrite();
      expect((await f.send("post", "", { key, body })).status).toBe(500);
      expect((await f.send("get", "?q=rolled back")).body.total).toBe(0);
      expect((await f.create(body, { key })).version).toBe(1);
    });

    it("keeps people who left on the record but refuses them as a new choice", async () => {
      const leaver = await f.addStaff("Lea Leaver");
      const initiative = await f.create(input({ memberStaffIds: [leaver] }));
      await f.archiveStaff(leaver);
      const renamed = await f.send("patch", `/${initiative.id}`, {
        body: edit(initiative, { name: "Renamed" }),
      });
      expect(renamed.body.members).toEqual([
        { staffId: leaver, displayName: "Lea Leaver", archived: true },
      ]);
      const refused = await f.send("post", "", { body: input({ ownerStaffId: leaver }) });
      expect(refused.body.code).toBe("Initiatives:STAFF_UNAVAILABLE");
      const promoted = await f.send("patch", `/${initiative.id}`, {
        body: edit((await f.send("get", `/${initiative.id}`)).body, {
          ownerStaffId: leaver,
          memberStaffIds: [],
        }),
      });
      expect(promoted.body.code).toBe("Initiatives:STAFF_UNAVAILABLE");
      const options = await f.send("get", "/staff-options");
      const ids = options.body.items.map((item: { staffId: string }) => item.staffId);
      expect(ids).toContain(owner);
      expect(ids).not.toContain(leaver);
    });

    it("validates input before writing", async () => {
      for (const body of [
        input({ name: " " }),
        input({ startDate: "2027-07-01" }),
        input({ status: "COMPLETED" }),
        input({ memberStaffIds: [member, member] }),
        input({ budget: 100 }),
      ]) {
        expect((await f.send("post", "", { body })).status).toBe(400);
      }
    });

    it("stores only ext.kv rows and refuses access while the app is disabled", async () => {
      await f.create(input());
      const rows = await prisma.extKv.findMany({
        where: { tenantId: f.tenantA, moduleId: "initiatives" },
        select: { scope: true },
      });
      expect(new Set(rows.map((row) => row.scope.split(":")[2]))).toEqual(
        new Set(["initiatives", "history", "replays"])
      );
      await f.setAppEnabled("initiatives", false);
      expect((await f.send("get", "")).status).toBe(403);
      // People stays on while Initiatives depends on it.
      await f.setAppEnabled("initiatives", true);
      await expect(f.setAppEnabled("people", false)).rejects.toThrow("dependent apps are enabled");
      expect((await f.send("get", "")).status).toBe(200);
    });
  }
);
