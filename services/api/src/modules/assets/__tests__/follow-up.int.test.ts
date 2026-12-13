import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { EquipmentReminderEvent } from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaService } from "@corely/data";
import { ExtStaffRepositoryAdapter } from "../../people/infrastructure/ext-staff-repository.adapter";
import { ExtTaskRepositoryAdapter } from "../../tasks/infrastructure/ext-task-repository.adapter";
import { FollowUpTasksAdapter } from "../infrastructure/follow-up-tasks.adapter";
import { assetsTestDatabase, type AssetsSendOptions } from "./assets-fixture";
import { followUpFixture, type FollowUpFixture } from "./follow-up-fixture";

const url = assetsTestDatabase();
const TODAY = "2026-12-12T10:00:00.000Z";

describe.skipIf(!url)(
  "Equipment follow-up against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    let prisma: PrismaService;
    let f: FollowUpFixture;
    let lena: string;
    let ben: string;
    let counter = 0;

    const register = async (overrides: object = {}) => {
      const response = await f.send("post", "", {
        body: { assetTag: `FU-${++counter}`, name: "Laptop 14", ...overrides },
      });
      expect(response.status).toBe(201);
      return response.body as { id: string; version: number; assetTag: string };
    };
    /** An item Lena should bring back on `due`. */
    const lent = async (due: string) => {
      const item = await register();
      const response = await f.sendAssets("post", `/equipment/${item.id}/custody`, {
        body: {
          staffId: lena,
          assignedAt: "2026-12-12T09:00:00.000Z",
          condition: "GOOD",
          expectedReturnDate: due,
        },
      });
      expect(response.status).toBe(201);
      const current = response.body.current as { id: string; version: number };
      return { item, current, reminder: { kind: "RETURN", sourceId: current.id, dueDate: due } };
    };
    const list = (query = "", options: AssetsSendOptions = {}) =>
      f.sendAssets("get", `/follow-ups?pageSize=100${query}`, options);
    const find = async (equipmentId: string, query = "&withinDays=365") =>
      (await list(query)).body.items.find(
        (entry: { equipment: { id: string } }) => entry.equipment.id === equipmentId
      );
    const remind = (equipmentId: string, body: object, options: AssetsSendOptions = {}) =>
      f.sendAssets("post", `/equipment/${equipmentId}/reminders`, {
        body: { remindOn: "2026-12-12", ownerStaffId: ben, ...body },
        ...options,
      });
    const followUpTasks = () =>
      prisma.auditLog.count({ where: { tenantId: f.tenantA, action: "tasks.context.follow-up" } });
    const pending = async (equipmentId: string) => {
      const events = await prisma.outboxEvent.findMany({
        where: { tenantId: f.tenantA, eventType: EquipmentReminderEvent },
      });
      const found = events.find((event) => event.payloadJson.includes(equipmentId));
      if (!found) {
        throw new Error("No scheduled delivery");
      }
      return { payload: JSON.parse(found.payloadJson) as unknown, availableAt: found.availableAt };
    };
    const managerContext = () => ({
      tenantId: f.tenantA,
      workspaceId: f.workspaceA,
      userId: f.users.manager,
    });

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await followUpFixture(prisma);
      lena = await f.addStaff("Lena", { accountId: f.users.custodian });
      ben = await f.addStaff("Ben");
    });
    beforeEach(() => f.setNow(TODAY));
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    it("lists due returns and warranties with the record and field each date comes from", async () => {
      const { item, current } = await lent("2026-12-10");
      const covered = await register({ warrantyEndDate: "2026-12-31" });
      expect(await find(item.id)).toMatchObject({
        kind: "RETURN",
        dueDate: "2026-12-10",
        overdue: true,
        source: {
          recordType: "custody-assignment",
          recordId: current.id,
          field: "expectedReturnDate",
          recordedAt: TODAY,
        },
        custodian: { displayName: "Lena", departed: false },
        reminder: null,
        canRemind: true,
        canCancel: false,
      });
      expect(await find(covered.id)).toMatchObject({
        kind: "WARRANTY",
        overdue: false,
        source: { recordType: "equipment", recordId: covered.id, field: "warrantyEndDate" },
        custodian: null,
      });
      expect((await list()).body.asOf).toBe("2026-12-12");
      expect(await find(covered.id, "&withinDays=7")).toBeUndefined();
      expect(await find(covered.id, "&kind=RETURN")).toBeUndefined();
      expect((await list("&withinDays=366")).status).toBe(400);
    });

    it("shows only what each role and workspace may see", async () => {
      const { item } = await lent("2026-12-11");
      const covered = await register({ warrantyEndDate: "2026-12-20" });
      const ids = (body: { items: { equipment: { id: string } }[] }) =>
        body.items.map((entry) => entry.equipment.id);

      const viewer = await list("", { actor: "viewer" });
      expect(viewer.body.access).toEqual({ canReadCustody: false, canUseTasks: false });
      expect(ids(viewer.body)).toContain(covered.id);
      expect(ids(viewer.body)).not.toContain(item.id);
      expect(JSON.stringify(viewer.body)).not.toContain("Lena");
      expect((await list("&kind=RETURN", { actor: "viewer" })).status).toBe(403);

      const auditor = await list("", { actor: "auditor" });
      expect(ids(auditor.body)).toContain(item.id);
      expect(auditor.body.items.some((entry: { canRemind: boolean }) => entry.canRemind)).toBe(
        false
      );
      for (const actor of ["bystander", "custodian", "writerOnly"] as const) {
        expect((await list("", { actor })).status).toBe(403);
      }
      expect((await list("", { actor: "outsider" })).body.items).toEqual([]);
      expect((await list("", { workspaceId: f.workspaceA2 })).body.items).toEqual([]);
    });

    it("creates one linked task per due date, whatever the key and however often it is asked", async () => {
      const { item, reminder } = await lent("2026-12-10");
      const before = await followUpTasks();
      const key = randomUUID();
      const first = await remind(item.id, reminder, { key });
      expect(first.status).toBe(201);
      expect(first.body.reminder.status).toBe("TASK_CREATED");
      const { taskId } = first.body.reminder;
      expect((await remind(item.id, reminder, { key })).body).toEqual(first.body);
      const other = await remind(item.id, { ...reminder, ownerStaffId: lena });
      expect(other.body.reminder.taskId).toBe(taskId);
      expect(await followUpTasks()).toBe(before + 1);
      expect(await find(item.id)).toMatchObject({ reminder: { taskId }, canRemind: false });

      const context = await f.taskContext.get(taskId, managerContext());
      expect(context.sources).toEqual([{ kind: "equipment", id: item.id, status: "available" }]);
    });

    it("creates one task when the first requests race", async () => {
      const { item, reminder } = await lent("2026-12-09");
      const before = await followUpTasks();
      const raced = await Promise.all([1, 2, 3, 4].map(() => remind(item.id, reminder)));
      expect(raced.map((response) => response.status)).toEqual([201, 201, 201, 201]);
      expect(new Set(raced.map((response) => response.body.reminder.taskId)).size).toBe(1);
      expect(await followUpTasks()).toBe(before + 1);
    });

    it.each(["immediate", "scheduled"] as const)(
      "keeps %s delivery in the same lock order as an ordinary task write",
      async (kind) => {
        const { item, reminder } = await lent("2026-12-18");
        let deliver: () => Promise<unknown> = () => Promise.resolve(remind(item.id, reminder));
        if (kind === "scheduled") {
          expect((await remind(item.id, { ...reminder, remindOn: "2026-12-14" })).status).toBe(201);
          f.setNow("2026-12-14T12:00:00.000Z");
          const { payload } = await pending(item.id);
          deliver = () => f.followUps.deliver(f.tenantA, payload);
        }
        const scope = managerContext();
        const kv = new PrismaExtKvAdapter(prisma);
        const tasks = new ExtTaskRepositoryAdapter(prisma, kv);
        const staff = new ExtStaffRepositoryAdapter(prisma, kv);
        let releaseTask!: () => void;
        const enteringTasks = new Promise<void>((resolve) => (releaseTask = resolve));
        let confirmTaskLock!: () => void;
        const taskLocked = new Promise<void>((resolve) => (confirmTaskLock = resolve));
        const create = FollowUpTasksAdapter.prototype.create;
        const spy = vi.spyOn(FollowUpTasksAdapter.prototype, "create").mockImplementation(function (
          this: FollowUpTasksAdapter,
          ...args: Parameters<FollowUpTasksAdapter["create"]>
        ) {
          releaseTask();
          return create.apply(this, args);
        });
        try {
          const competingWrite = tasks.transaction(scope, async (tx) => {
            confirmTaskLock();
            await enteringTasks;
            await staff.lock(scope, tx);
          });
          await Promise.race([taskLocked, competingWrite]);
          const reminderWrite = deliver().finally(releaseTask);
          const results = await Promise.allSettled([competingWrite, reminderWrite]);
          expect(results.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
          expect(await find(item.id)).toMatchObject({
            reminder: { status: "TASK_CREATED", taskId: expect.any(String) },
          });
        } finally {
          spy.mockRestore();
        }
      }
    );

    it("hides another assignee's task from a reader who can see only their own tasks", async () => {
      const { item, reminder } = await lent("2026-12-10");
      const { taskId } = (await remind(item.id, reminder)).body.reminder;
      expect(taskId).toBeTruthy();
      const response = await list("&withinDays=365", { actor: "auditor" });
      expect(response.body.access.canUseTasks).toBe(true);
      expect(response.body.items).toContainEqual(
        expect.objectContaining({
          equipment: expect.objectContaining({ id: item.id }),
          reminder: expect.objectContaining({ status: "TASK_CREATED", taskId: null }),
        })
      );
    });

    it("removes the link from the task when the reader loses equipment access", async () => {
      const { item, reminder } = await lent("2026-12-10");
      const { taskId } = (await remind(item.id, reminder)).body.reminder;
      const { roleId } = await prisma.membership.findFirstOrThrow({
        where: { tenantId: f.tenantA, userId: f.users.manager },
      });
      const grant = { tenantId: f.tenantA, roleId, permissionKey: "assets.equipment.read" };
      await prisma.rolePermissionGrant.deleteMany({ where: grant });
      try {
        const context = await f.taskContext.get(taskId, managerContext());
        expect(context.sources).toEqual([{ kind: "equipment", status: "unavailable" }]);
        expect(JSON.stringify(context)).not.toContain(item.id);
      } finally {
        await prisma.rolePermissionGrant.create({ data: { ...grant, effect: "ALLOW" } });
      }
    });

    it("delivers a scheduled reminder once, on its day", async () => {
      const { item, reminder } = await lent("2026-12-20");
      const before = await followUpTasks();
      const scheduled = await remind(item.id, { ...reminder, remindOn: "2026-12-18" });
      expect(scheduled.body.reminder).toMatchObject({ status: "SCHEDULED", taskId: null });
      expect(await followUpTasks()).toBe(before);
      expect(await find(item.id)).toMatchObject({ canRemind: false, canCancel: true });
      const { payload, availableAt } = await pending(item.id);
      expect(availableAt?.toISOString()).toBe("2026-12-18T06:00:00.000Z");

      f.setNow("2026-12-18T06:00:05.000Z");
      await Promise.all([1, 2, 3].map(() => f.followUps.deliver(f.tenantA, payload)));
      await f.followUps.deliver(f.tenantA, payload);
      expect(await followUpTasks()).toBe(before + 1);
      expect((await find(item.id)).reminder).toMatchObject({ status: "TASK_CREATED" });
    });

    it("creates no task when the item came back before the reminder", async () => {
      const { item, current, reminder } = await lent("2026-12-20");
      await remind(item.id, { ...reminder, remindOn: "2026-12-18" });
      const { payload } = await pending(item.id);
      const returned = await f.sendAssets(
        "post",
        `/equipment/${item.id}/custody/${current.id}/return`,
        {
          body: {
            version: current.version,
            returnedAt: "2026-12-12T09:30:00.000Z",
            condition: "GOOD",
          },
        }
      );
      expect(returned.status).toBe(201);
      const before = await followUpTasks();
      await f.followUps.deliver(f.tenantA, payload);
      expect(await followUpTasks()).toBe(before);
      expect(await find(item.id)).toBeUndefined();
      expect(
        await prisma.auditLog.count({
          where: { tenantId: f.tenantA, action: "assets.reminder.outdated" },
        })
      ).toBe(1);
      expect((await remind(item.id, reminder)).body.code).toBe("Assets:DUE_DATE_CHANGED");
    });

    it("blocks a delivery when the owner left or Tasks was turned off, and can be asked again", async () => {
      const mia = await f.addStaff("Mia");
      const left = await lent("2026-12-20");
      const off = await lent("2026-12-21");
      const later = { remindOn: "2026-12-18" };
      await remind(left.item.id, { ...left.reminder, ...later, ownerStaffId: mia });
      await remind(off.item.id, { ...off.reminder, ...later });
      const before = await followUpTasks();
      await f.archiveStaff(mia);
      await f.followUps.deliver(f.tenantA, (await pending(left.item.id)).payload);
      await f.setAppEnabled("tasks", f.tenantA, false);
      try {
        await f.followUps.deliver(f.tenantA, (await pending(off.item.id)).payload);
      } finally {
        await f.setAppEnabled("tasks", f.tenantA, true);
      }
      expect(await followUpTasks()).toBe(before);
      for (const { item } of [left, off]) {
        expect(await find(item.id)).toMatchObject({
          reminder: { status: "BLOCKED" },
          canRemind: true,
        });
      }
      const again = await remind(left.item.id, left.reminder);
      expect(again.body.reminder.status).toBe("TASK_CREATED");
    });

    it("cancels a scheduled reminder so a late delivery does nothing", async () => {
      const { item, reminder } = await lent("2026-12-20");
      const scheduled = await remind(item.id, { ...reminder, remindOn: "2026-12-18" });
      const { version } = scheduled.body.reminder;
      const { payload } = await pending(item.id);
      const cancel = (expected: number, actor: AssetsSendOptions["actor"] = "manager") =>
        f.sendAssets("post", `/equipment/${item.id}/reminders/cancel`, {
          body: { ...reminder, version: expected },
          actor,
        });
      expect((await cancel(version, "auditor")).status).toBe(403);
      expect((await cancel(version + 1)).status).toBe(409);
      expect((await cancel(version)).body.reminder.status).toBe("CANCELLED");
      const before = await followUpTasks();
      await f.followUps.deliver(f.tenantA, payload);
      expect(await followUpTasks()).toBe(before);
    });

    it("refuses reminders without access, with a stale date or an inactive owner", async () => {
      const { item, reminder } = await lent("2026-12-10");
      const before = await followUpTasks();
      for (const actor of ["viewer", "auditor", "custodian", "bystander"] as const) {
        expect((await remind(item.id, reminder, { actor })).status).toBe(403);
      }
      expect((await remind(item.id, reminder, { actor: "outsider" })).status).toBe(409);
      expect((await remind(item.id, { ...reminder, dueDate: "2026-12-11" })).body.code).toBe(
        "Assets:DUE_DATE_CHANGED"
      );
      const unknown = await remind(item.id, { ...reminder, ownerStaffId: randomUUID() });
      expect(unknown.body.code).toBe("Assets:CUSTODIAN_UNAVAILABLE");
      expect(await followUpTasks()).toBe(before);
    });

    it("rolls the task back when its record cannot be completed", async () => {
      const { item, reminder } = await lent("2026-12-10");
      const before = await followUpTasks();
      f.failNextAuditWrite();
      expect((await remind(item.id, reminder)).status).toBe(500);
      expect(await followUpTasks()).toBe(before);
      expect((await find(item.id)).reminder).toBeNull();
    });

    it("stays useful without Tasks: list, export and checklist work", async () => {
      const { item, reminder } = await lent("2026-12-10");
      await f.setAppEnabled("tasks", f.tenantA, false);
      try {
        expect((await list()).body.access.canUseTasks).toBe(false);
        expect(await find(item.id)).toMatchObject({ canRemind: false });
        expect((await remind(item.id, reminder)).body.code).toBe("Assets:TASKS_UNAVAILABLE");
        expect((await f.sendAssets("get", "/follow-ups/csv")).status).toBe(200);
        const checklist = await f.sendAssets("get", `/equipment/${item.id}/return-checklist`);
        expect(checklist.status).toBe(200);
      } finally {
        await f.setAppEnabled("tasks", f.tenantA, true);
      }
    });

    it("exports the same rows as safe CSV and records who exported", async () => {
      const item = await register({ name: "=HYPERLINK(1)", warrantyEndDate: "2026-12-30" });
      const response = await f.sendAssets("get", "/follow-ups/csv?kind=WARRANTY");
      expect(response.status).toBe(200);
      expect(response.headers["content-disposition"]).toContain(
        "equipment-follow-ups-2026-12-12.csv"
      );
      expect(response.headers["cache-control"]).toContain("no-store");
      expect(response.text).toContain(item.assetTag);
      expect(response.text).toContain("equipment.warrantyEndDate");
      expect(response.text).not.toMatch(/(^|[,"])=HYPERLINK/m);
      expect(
        await prisma.auditLog.count({
          where: { tenantId: f.tenantA, action: "assets.follow-ups.exported" },
        })
      ).toBeGreaterThan(0);
      expect((await f.sendAssets("get", "/follow-ups/csv", { actor: "bystander" })).status).toBe(
        403
      );
      const limited = await f.sendAssets("get", "/follow-ups/csv", { actor: "viewer" });
      expect(limited.text).not.toContain("Lena");
    });

    it("prepares a return checklist without changing custody", async () => {
      const { item, current } = await lent("2026-12-10");
      const path = `/equipment/${item.id}/return-checklist`;
      const response = await f.sendAssets("get", path);
      expect(response.body.steps.map((step: { code: string }) => step.code)).toEqual([
        "CHECK_IDENTIFIERS",
        "COMPARE_CONDITION",
        "RECORD_RETURN",
      ]);
      expect(response.body.sources).toContainEqual(
        expect.objectContaining({ recordId: current.id, version: current.version })
      );
      const custody = await f.sendAssets("get", `/equipment/${item.id}/custody`);
      expect(custody.body.current).toMatchObject({ id: current.id, version: current.version });
      expect((await f.sendAssets("get", path, { actor: "viewer" })).status).toBe(403);
      const free = await register();
      const nothing = await f.sendAssets("get", `/equipment/${free.id}/return-checklist`);
      expect([nothing.status, nothing.body.code]).toEqual([409, "Assets:NOT_IN_CUSTODY"]);
    });

    it("links a bill optionally and hides it from people who may not open it", async () => {
      const item = await register();
      const path = `/equipment/${item.id}/purchase-reference`;
      const put = (body: object, options: AssetsSendOptions = {}) =>
        f.sendAssets("put", path, { body, ...options });
      const bill = { id: "bill-1", workspaceId: f.workspaceA, billNumber: "RE-77" };
      f.bills.set("bill-1", { ...bill, billDate: "2026-11-02" });
      f.bills.set("bill-2", { ...bill, id: "bill-2", workspaceId: f.workspaceA2, billDate: null });

      expect((await f.sendAssets("get", path)).body).toEqual({ status: "none", version: 0 });
      for (const vendorBillId of ["bill-2", "missing"]) {
        expect((await put({ version: 0, vendorBillId })).body.code).toBe("Assets:BILL_UNAVAILABLE");
      }
      expect((await put({ version: 0, vendorBillId: "bill-1" })).body).toEqual({
        status: "available",
        version: 1,
        vendorBillId: "bill-1",
        billNumber: "RE-77",
        billDate: "2026-11-02",
      });
      expect((await put({ version: 0, vendorBillId: null })).status).toBe(409);
      expect((await put({ version: 1, vendorBillId: null }, { actor: "viewer" })).status).toBe(403);
      const hidden = { status: "unavailable", version: 1 };
      expect((await f.sendAssets("get", path, { actor: "viewer" })).body).toEqual(hidden);
      await f.setAppEnabled("purchasing", f.tenantA, false);
      try {
        expect((await f.sendAssets("get", path)).body).toEqual(hidden);
        expect((await f.send("get", `/${item.id}`)).status).toBe(200);
        expect((await put({ version: 1, vendorBillId: null })).body.status).toBe("none");
      } finally {
        await f.setAppEnabled("purchasing", f.tenantA, true);
      }
    });
  }
);
