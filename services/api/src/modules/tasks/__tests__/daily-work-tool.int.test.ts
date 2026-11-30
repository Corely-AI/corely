import { randomUUID } from "node:crypto";
import { DailyWorkToolResultSchema, type EmployeeTask } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tasksFixture } from "./task-fixture";

const databaseUrl = process.env.TASKS_TEST_DATABASE_URL;
const disposable =
  !!databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/tasks_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl);

describe.skipIf(!disposable)("Daily Work tool lookup", () => {
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof tasksFixture>>;
  let mine: EmployeeTask;
  const dueAt = "2026-11-30T09:00:00.000Z";
  const title = "Open the reception desk";

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    prisma = new PrismaService();
    await prisma.$connect();
    fixture = await tasksFixture(prisma);
    fixture.toolEnv.BACKOFFICE_WEBMCP_ENABLED = true;
    const { tasks, usecase, ctx, staff } = fixture;
    const owner = await usecase.command(
      "create",
      null,
      { displayName: "Synthetic linked staff", accountId: staff },
      randomUUID(),
      ctx
    );
    const colleague = await usecase.command(
      "create",
      null,
      { displayName: "Synthetic colleague" },
      randomUUID(),
      ctx
    );
    mine = await tasks.command(
      "create",
      null,
      { title, ownerStaffId: owner.id, dueAt },
      randomUUID(),
      ctx
    );
    for (let i = 1; i <= 10; i++) {
      await tasks.command(
        "create",
        null,
        { title: `Prepare team station ${i}`, ownerStaffId: colleague.id },
        randomUUID(),
        ctx
      );
    }
  }, 30_000);

  afterAll(async () => {
    await fixture?.cleanup();
    await prisma?.onModuleDestroy();
  });

  function api(
    method: "get" | "post",
    path = "/tasks/tool-lookup",
    user = "manager",
    workspace = fixture.workspaceA
  ) {
    return request(fixture.app.getHttpServer())
      [method](path)
      .set("Authorization", `Bearer ${user}`)
      .set("X-Workspace-Id", workspace);
  }

  it("defaults the browser adapter off and leaves the original Tasks route available", async () => {
    fixture.toolEnv.BACKOFFICE_WEBMCP_ENABLED = false;
    try {
      expect((await api("get", "/tasks/tool-lookup/access")).body).toEqual({ allowed: false });
      expect((await api("post").send({})).status).toBe(404);
      expect((await api("get", "/tasks")).status).toBe(200);
      const result = await fixture.tasks.lookupForTool(
        {},
        { ...fixture.ctx, userId: fixture.staff }
      );
      expect(result.tasks).toMatchObject([{ id: mine.id }]);
    } finally {
      fixture.toolEnv.BACKOFFICE_WEBMCP_ENABLED = true;
    }
  });

  it("shares a bounded projection across the owner and authenticated HTTP adapter", async () => {
    const { tasks, ctx, staff } = fixture;

    const startedAt = Date.now();
    const access = await api("get", "/tasks/tool-lookup/access", "staff");
    expect(access.status).toBe(200);
    expect(access.body).toEqual({ allowed: true });
    const personal = await api("post", undefined, "staff").send({});
    expect(personal.status).toBe(200);
    expect(personal.headers["cache-control"]).toBe("private, no-store");
    const result = DailyWorkToolResultSchema.parse(personal.body);
    expect(Date.parse(result.retrievedAt)).toBeGreaterThanOrEqual(startedAt);
    expect(Date.parse(result.retrievedAt)).toBeLessThanOrEqual(Date.now());
    expect(result.truncated).toBe(false);
    expect(result.tasks).toEqual([
      {
        id: mine.id,
        title,
        status: "OPEN",
        dueAt,
        updatedAt: mine.updatedAt,
        sourceUrl: `${fixture.toolEnv.WEB_BASE_URL}/tasks?task=${mine.id}`,
      },
    ]);
    expect((await tasks.lookupForTool({}, { ...ctx, userId: staff })).tasks).toEqual(result.tasks);

    const manager = await api("post").send({});
    expect(manager.status).toBe(200);
    const managed = DailyWorkToolResultSchema.parse(manager.body);
    expect(managed.tasks).toHaveLength(10);
    expect(managed.truncated).toBe(true);
    expect((await tasks.lookupForTool({}, ctx)).tasks).toEqual(managed.tasks);
    expect((await api("post").send({ status: "COMPLETED" })).body).toMatchObject({
      tasks: [],
      truncated: false,
    });
    await tasks.command("complete", mine.id, { version: mine.version }, randomUUID(), ctx);
    try {
      const completed = await api("post", undefined, "staff").send({ status: "COMPLETED" });
      expect(DailyWorkToolResultSchema.parse(completed.body).tasks).toMatchObject([
        { id: mine.id, status: "COMPLETED" },
      ]);
    } finally {
      mine = await tasks.command(
        "reopen",
        mine.id,
        { version: mine.version + 1 },
        randomUUID(),
        ctx
      );
    }
  });

  it("rejects authority selectors and enforces current membership and permission", async () => {
    const { tasks, ctx, staff, staffRole, tenantA, workspaceA, workspaceA2, workspaceB } = fixture;
    for (const invalid of [
      { workspaceId: workspaceA2 },
      { tenantId: tenantA },
      { userId: staff },
      { actorId: staff },
      { status: "all" },
      { q: "unknown" },
      { pageSize: 100 },
    ]) {
      expect((await api("post").send(invalid)).status).toBe(400);
    }
    expect((await api("post", "/tasks/tool-lookup?view=team").send({})).status).toBe(400);
    expect((await api("post", undefined, "missing").send({})).status).toBe(401);
    expect((await api("post", undefined, "staff", workspaceA2).send({})).status).toBe(403);
    expect((await api("post", undefined, "outsider").send({})).status).toBe(403);
    expect((await api("post", undefined, "manager", workspaceA2).send({})).body).toMatchObject({
      tasks: [],
      truncated: false,
    });
    expect((await api("post", undefined, "outsider", workspaceB).send({})).body).toMatchObject({
      tasks: [],
      truncated: false,
    });
    await expect(tasks.lookupForTool({}, { ...ctx, workspaceId: workspaceB })).rejects.toThrow(
      "Workspace access denied"
    );
    await expect(
      tasks.lookupForTool({}, { ...ctx, tenantAdminRoleId: fixture.managerRole })
    ).rejects.toThrow("Workspace member access required");

    const grant = { tenantId: tenantA, roleId: staffRole, permissionKey: "tasks.read" };
    await prisma.rolePermissionGrant.updateMany({ where: grant, data: { effect: "DENY" } });
    try {
      expect((await api("get", "/tasks/tool-lookup/access", "staff")).body).toEqual({
        allowed: false,
      });
      expect((await api("post", undefined, "staff").send({})).status).toBe(403);
      await expect(tasks.lookupForTool({}, { ...ctx, userId: staff })).rejects.toThrow(
        "Task access denied"
      );
    } finally {
      await prisma.rolePermissionGrant.updateMany({ where: grant, data: { effect: "ALLOW" } });
    }

    const membership = { workspaceId_userId: { workspaceId: workspaceA, userId: staff } };
    await prisma.workspaceMembership.update({ where: membership, data: { status: "DISABLED" } });
    try {
      expect((await api("post", undefined, "staff").send({})).status).toBe(403);
      await expect(tasks.lookupForTool({}, { ...ctx, userId: staff })).rejects.toThrow(
        "Workspace access denied"
      );
    } finally {
      await prisma.workspaceMembership.update({ where: membership, data: { status: "ACTIVE" } });
    }
  });

  it("fails closed when either Tasks or People is disabled", async () => {
    const { tasks, ctx, tenantA, manager, entitlementService } = fixture;
    for (const app of ["tasks", "people"]) {
      await entitlementService.updateAppEnablement(tenantA, app, false, manager, true);
      try {
        expect((await api("get", "/tasks/tool-lookup/access")).body).toEqual({ allowed: false });
        expect((await api("post").send({})).status).toBe(403);
        await expect(tasks.lookupForTool({}, ctx)).rejects.toThrow(
          "Tasks and People must be enabled"
        );
      } finally {
        await entitlementService.updateAppEnablement(tenantA, "tasks", true, manager);
      }
    }
  });
});
