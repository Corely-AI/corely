import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InitiativeTasks, InitiativeView } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { initiativesTestDatabase, type InitiativesSendOptions } from "./initiatives-fixture";
import { milestoneTasksFixture, type MilestoneTasksFixture } from "./milestone-tasks-fixture";

const url = initiativesTestDatabase();

describe.skipIf(!url)(
  "Milestones over shared Tasks against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    let prisma: PrismaService;
    let f: MilestoneTasksFixture;
    let member: string;
    let other: string;

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await milestoneTasksFixture(prisma);
      member = await f.addStaff("Mila Member", { accountId: f.users.member });
      other = await f.addStaff("Otto Other", { accountId: f.users.stranger });
    });
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    /** An initiative with one milestone per name. */
    async function initiative(...names: string[]) {
      let view = await f.create({
        name: "Move the studio",
        ownerStaffId: member,
        memberStaffIds: [],
        status: "ACTIVE",
      });
      for (const name of names) {
        const response = await f.send("post", `/${view.id}/milestones`, {
          body: { version: view.version, name },
        });
        expect(response.status, response.text).toBe(201);
        view = response.body as InitiativeView;
      }
      return view;
    }
    const milestonePath = (view: InitiativeView, index = 0) =>
      `/${view.id}/milestones/${view.milestones[index].id}`;
    async function newTask(title: string, ownerStaffId: string) {
      const response = await f.sendTo("post", "/tasks", { body: { title, ownerStaffId } });
      expect(response.status, response.text).toBe(201);
      return response.body as { id: string; version: number };
    }
    const link = (view: InitiativeView, taskId: string, options: InitiativesSendOptions = {}) =>
      f.send("post", `${milestonePath(view)}/task-links`, { ...options, body: { taskId } });
    const tasks = async (view: InitiativeView, options: InitiativesSendOptions = {}) =>
      (await f.send("get", `/${view.id}/tasks`, options)).body as InitiativeTasks;
    const taskRows = () =>
      prisma.extKv.findMany({
        where: { tenantId: f.tenantA, moduleId: "tasks" },
        orderBy: [{ scope: "asc" }, { key: "asc" }],
      });

    it("keeps milestones ordered, versioned and restricted to managers", async () => {
      let view = await initiative("Sign lease", "Paint rooms", "Open doors");
      const [lease, paint, open] = view.milestones.map(({ id }) => id);
      const command = async (path: string, body: object, method: "post" | "patch" = "post") => {
        const response = await f.send(method, `/${view.id}/milestones${path}`, {
          body: { version: view.version, ...body },
        });
        expect(response.status, response.text).toBe(method === "post" ? 201 : 200);
        view = response.body;
      };
      await command("/order", { milestoneIds: [lease, open, paint] });
      await command(`/${open}`, { name: "Open the doors", targetDate: "2027-06-30" }, "patch");
      await command(`/${lease}/reach`, {});
      expect(view.milestones).toEqual([
        { id: lease, name: "Sign lease", targetDate: null, reachedAt: expect.any(String) },
        { id: open, name: "Open the doors", targetDate: "2027-06-30", reachedAt: null },
        { id: paint, name: "Paint rooms", targetDate: null, reachedAt: null },
      ]);
      await command(`/${lease}/reopen`, {});
      await command(`/${paint}/remove`, {});
      const saved = (await f.send("get", `/${view.id}`, { actor: "member" })).body;
      expect(saved.milestones.map(({ name }: { name: string }) => name)).toEqual([
        "Sign lease",
        "Open the doors",
      ]);

      const stale = await f.send("post", `/${view.id}/milestones`, {
        body: { version: 1, name: "Late" },
      });
      expect(stale.body.code).toBe("Initiatives:STALE_VERSION");
      const denied = await f.send("post", `/${view.id}/milestones`, {
        actor: "member",
        body: { version: view.version, name: "Not allowed" },
      });
      expect(denied.status).toBe(403);
      const foreign = await f.send("post", `/${view.id}/milestones`, {
        actor: "outsider",
        body: { version: view.version, name: "Not theirs" },
      });
      expect(foreign.status).toBe(404);
      const history = (await f.send("get", `/${view.id}/history`)).body.items;
      expect(history[0]).toMatchObject({
        kind: "MILESTONE_REMOVED",
        milestone: { name: "Paint rooms" },
      });

      // Editing the initiative keeps its milestones.
      const { name, description, ownerStaffId, memberStaffIds, startDate, targetDate } = view;
      const edited = await f.send("patch", `/${view.id}`, {
        body: {
          version: view.version,
          name: `${name}!`,
          description,
          ownerStaffId,
          memberStaffIds,
          startDate,
          targetDate,
          status: "ON_HOLD",
        },
      });
      expect(edited.body.milestones).toEqual(view.milestones);
    });

    it("creates a task that the assignee completes in Daily Work", async () => {
      const view = await initiative("Sign lease");
      const key = randomUUID();
      const body = {
        title: "Call the landlord",
        ownerStaffId: member,
        dueAt: "2027-01-20T09:00:00.000Z",
      };
      const create = () => f.send("post", `${milestonePath(view)}/tasks`, { key, body });
      const created = await create();
      expect(created.status, created.text).toBe(201);
      // A retry returns the same task.
      expect((await create()).body.items).toEqual(created.body.items);
      const [item] = created.body.items;
      expect(item).toMatchObject({
        title: "Call the landlord",
        status: "OPEN",
        ownerName: "Mila Member",
        milestoneId: view.milestones[0].id,
      });

      const mine = await f.sendTo("get", "/tasks?view=mine", { actor: "member" });
      expect(mine.body.items.map(({ id }: { id: string }) => id)).toContain(item.id);
      const context = await f.sendTo("get", `/tasks/${item.id}/context`, { actor: "member" });
      expect(context.body.sources).toEqual([
        {
          kind: "milestone",
          id: `${view.id}_${view.milestones[0].id}`,
          status: "available",
        },
      ]);

      // Status and due date change in Tasks; the milestone shows them without any copy.
      const done = await f.sendTo("post", `/tasks/${item.id}/complete`, {
        actor: "member",
        body: { version: 1 },
      });
      expect(done.body.status, done.text).toBe("COMPLETED");
      expect((await tasks(view)).items[0].status).toBe("COMPLETED");
      const stored = await prisma.extKv.findMany({
        where: { tenantId: f.tenantA, moduleId: "initiatives", scope: { endsWith: ":links" } },
      });
      const row = stored.find(({ key: id }) => id === `${view.id}:${item.id}`);
      expect(Object.keys(row?.value as object).sort()).toEqual([
        "initiativeId",
        "linkedAt",
        "linkedByUserId",
        "milestoneId",
        "taskId",
      ]);
    });

    it("links an existing task without writing to Tasks storage", async () => {
      const view = await initiative("Sign lease");
      const task = await newTask("Existing task", other);
      const before = await taskRows();
      const linked = await link(view, task.id);
      expect(linked.status, linked.text).toBe(201);
      expect(linked.body.items).toEqual([
        expect.objectContaining({ id: task.id, ownerName: "Otto Other" }),
      ]);
      const again = await link(view, task.id);
      expect(again.body.code).toBe("Initiatives:TASK_ALREADY_LINKED");
      const unlinked = await f.send("delete", `/${view.id}/task-links/${task.id}`);
      expect(unlinked.status).toBe(200);
      expect(unlinked.body.items).toEqual([]);
      expect(await taskRows()).toEqual(before);
    });

    it("rejects a task the user may not read with the same answer as a missing one", async () => {
      const view = await initiative("Sign lease");
      const task = await newTask("Private to Otto", other);
      const answers = [
        await link(view, task.id, { actor: "coordinator" }),
        await link(view, randomUUID(), { actor: "coordinator" }),
        // A task of another workspace is missing for everyone here.
        await link(view, randomUUID()),
      ];
      for (const answer of answers) {
        expect(answer.status).toBe(400);
        expect(answer.body.code).toBe("Initiatives:TASK_UNAVAILABLE");
      }
      expect((await tasks(view)).items).toEqual([]);

      // Linked by someone who may see it, the task stays hidden from the others.
      await link(view, task.id);
      const seen = await tasks(view, { actor: "member" });
      expect(seen).toMatchObject({
        available: true,
        items: [],
        hidden: [{ milestoneId: view.milestones[0].id, count: 1 }],
        access: { canCreate: false, canLink: false },
      });
      expect(JSON.stringify(seen)).not.toContain("Private to Otto");
      expect(JSON.stringify(seen)).not.toContain(task.id);
      const unlink = await f.send("delete", `/${view.id}/task-links/${task.id}`, {
        actor: "coordinator",
      });
      expect(unlink.body.code).toBe("Initiatives:TASK_UNAVAILABLE");
    });

    it("counts open, completed and overdue tasks per milestone from Tasks", async () => {
      const view = await initiative("Sign lease", "Open doors");
      const [lease, doors] = view.milestones.map(({ id }) => id);
      const add = async (title: string, ownerStaffId: string, dueAt: string | null) => {
        const response = await f.send("post", `${milestonePath(view)}/tasks`, {
          body: { title, ownerStaffId, dueAt },
        });
        expect(response.status, response.text).toBe(201);
        return (response.body as InitiativeTasks).items.find((task) => task.title === title);
      };
      const late = await add("Late", member, "2020-01-01T09:00:00.000Z");
      await add("Later", member, "2120-01-01T09:00:00.000Z");
      await add("Late for Otto", other, "2020-01-01T09:00:00.000Z");
      const doors0 = { milestoneId: doors, open: 0, completed: 0, overdue: 0 };
      expect(late?.overdue).toBe(true);
      expect((await tasks(view)).progress).toEqual([
        { milestoneId: lease, open: 3, completed: 0, overdue: 2 },
        doors0,
      ]);

      // The member's counts leave out Otto's task and say that one is hidden.
      const seen = await tasks(view, { actor: "member" });
      expect(seen.progress).toEqual([
        { milestoneId: lease, open: 2, completed: 0, overdue: 1 },
        doors0,
      ]);
      expect(seen.hidden).toEqual([{ milestoneId: lease, count: 1 }]);

      // A completed task is no longer overdue. Nothing was saved with the initiative.
      await f.sendTo("post", `/tasks/${late?.id}/complete`, {
        actor: "member",
        body: { version: 1 },
      });
      expect((await tasks(view)).progress[0]).toEqual({
        milestoneId: lease,
        open: 2,
        completed: 1,
        overdue: 1,
      });
      // The same tasks are overdue in Daily Work.
      const overdue = await f.sendTo("get", "/tasks?view=team&due=overdue");
      expect(overdue.body.items.map(({ title }: { title: string }) => title)).toEqual([
        "Late for Otto",
      ]);
    });

    it("needs both the initiative and the task permission to create a task", async () => {
      const view = await initiative("Sign lease");
      const body = { title: "Not created", ownerStaffId: member };
      const path = `${milestonePath(view)}/tasks`;
      const coordinator = await f.send("post", path, { actor: "coordinator", body });
      expect(coordinator.body.code).toBe("Initiatives:TASK_CREATION_DENIED");
      expect((await f.send("post", path, { actor: "member", body })).status).toBe(403);
      expect((await f.send("post", path, { actor: "outsider", body })).status).toBe(404);
      const all = await f.sendTo("get", "/tasks?q=Not%20created");
      expect(all.body.total).toBe(0);
    });

    it("rolls back the task when the link cannot be recorded", async () => {
      const view = await initiative("Sign lease");
      f.failNextAuditWrite("initiatives.task.created");
      const failed = await f.send("post", `${milestonePath(view)}/tasks`, {
        body: { title: "Rolled back task", ownerStaffId: member },
      });
      expect(failed.status).toBe(500);
      expect((await f.sendTo("get", "/tasks?q=Rolled%20back")).body.total).toBe(0);
      expect((await tasks(view)).items).toEqual([]);
    });

    it("leaves tasks intact when a milestone is removed", async () => {
      const view = await initiative("Sign lease", "Open doors");
      const created = await f.send("post", `${milestonePath(view)}/tasks`, {
        body: { title: "Survives", ownerStaffId: member },
      });
      const [own] = created.body.items;
      const linked = await newTask("Also survives", other);
      await link(view, linked.id);
      const kept = await newTask("On the other milestone", other);
      await f.send("post", `${milestonePath(view, 1)}/task-links`, { body: { taskId: kept.id } });
      const before = await taskRows();

      const removed = await f.send("post", `${milestonePath(view)}/remove`, {
        body: { version: view.version },
      });
      expect(removed.status).toBe(201);
      expect(await taskRows()).toEqual(before);
      expect((await tasks(view)).items.map(({ id }) => id)).toEqual([kept.id]);
      for (const id of [own.id, linked.id]) {
        expect((await f.sendTo("get", `/tasks/${id}`)).body.status).toBe("OPEN");
      }
      // The task remembers that it came from a milestone, without a link that leads nowhere.
      const context = await f.sendTo("get", `/tasks/${own.id}/context`, { actor: "member" });
      expect(context.body.sources).toEqual([{ kind: "milestone", status: "unavailable" }]);
      // Linking to the removed milestone fails.
      expect((await link(view, linked.id)).body.code).toBe("Initiatives:MILESTONE_NOT_FOUND");
    });

    it("links a task once when two people link it at the same time", async () => {
      const view = await initiative("Sign lease");
      const task = await newTask("Linked twice", member);
      const results = await Promise.all([link(view, task.id), link(view, task.id)]);
      expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect((await tasks(view)).items).toHaveLength(1);
    });

    it("keeps the milestones usable while Tasks is disabled", async () => {
      const view = await initiative("Sign lease");
      await link(view, (await newTask("Hidden for now", member)).id);
      await f.setAppEnabled("tasks", false);
      try {
        expect((await f.send("get", `/${view.id}`)).body.milestones).toHaveLength(1);
        expect(await tasks(view)).toMatchObject({
          available: false,
          items: [],
          access: { canCreate: false, canLink: false },
        });
      } finally {
        await f.setAppEnabled("tasks", true);
      }
      expect((await tasks(view)).items).toHaveLength(1);
    });
  }
);
