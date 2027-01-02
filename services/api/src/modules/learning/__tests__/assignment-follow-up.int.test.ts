import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { TrainingAssignmentDueEvent } from "@corely/contracts";
import { assignmentsFixture, type AssignmentsFixture } from "./assignments-fixture";
import {
  assignmentHelpers,
  type AssignBody,
  type DetailBody,
  type ItemBody,
} from "./assignments-test-helpers";
import { learningTestDatabase } from "./learning-fixture";

const url = learningTestDatabase();
const TODAY = "2027-01-04T10:00:00.000Z";

describe.skipIf(!url)(
  "Training record visibility and follow-up against disposable PostgreSQL",
  { timeout: 90000 },
  () => {
    let prisma: PrismaService;
    let f: AssignmentsFixture;
    let lena: string;
    let ben: string;
    let mia: string;
    let rita: string;
    const h = assignmentHelpers(() => f);
    const scope = () => ({ tenantId: f.tenantA, workspaceId: f.workspaceA });
    const tasksFor = async (assignmentId: string) => {
      const record = await f.repo.getAssignment(scope(), assignmentId);
      const all = await f.taskRepo.list(scope());
      return { record, all, task: all.find((task) => task.id === record?.followUp.taskId) };
    };
    const pending = async (assignmentId: string) => {
      const events = await prisma.outboxEvent.findMany({
        where: { tenantId: f.tenantA, eventType: TrainingAssignmentDueEvent },
      });
      return events
        .map((event) => ({
          availableAt: event.availableAt,
          payload: JSON.parse(event.payloadJson) as { assignmentId: string; dueDate: string },
        }))
        .filter((event) => event.payload.assignmentId === assignmentId);
    };
    /** Delivers every queued follow-up event of the record, as the outbox runner does. */
    const deliver = async (assignmentId: string) => {
      for (const event of await pending(assignmentId)) {
        await f.followUps.deliverDue(f.tenantA, event.payload);
      }
    };
    const followUpAudit = async (assignmentId: string): Promise<string[]> =>
      (
        await prisma.auditLog.findMany({
          where: { tenantId: f.tenantA, entityId: assignmentId },
          orderBy: { createdAt: "asc" },
        })
      )
        .map((row) => row.action)
        .filter((action) => action.startsWith("learning.assignment.follow-up"));

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await assignmentsFixture(prisma);
      mia = await f.addStaff("Mia Team Lead", { actor: "mia" });
      lena = await f.addStaff("Lena Example", { actor: "lena", managerStaffId: mia });
      ben = await f.addStaff("Ben Example", { actor: "ben" });
      rita = await f.addStaff("Rita Reviewer", { actor: "rita" });
    });
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    it("shows staff their own training, managers their reports and owners everything", async () => {
      const path = await h.publishedPath([h.link()], rita);
      const lenaRecord = await h.assigned(path.id, lena, "2027-01-20");
      const benRecord = await h.assigned(path.id, ben);

      const ownerList = await f.send("get", `/assignments?pathId=${path.id}`);
      expect(ownerList.status).toBe(200);
      expect(ownerList.body).toMatchObject({
        total: 2,
        asOf: "2027-01-04",
        access: { canManage: true },
      });
      // Dated training comes before undated training.
      expect(ownerList.body.items.map((item: ItemBody) => item.id)).toEqual([
        lenaRecord.id,
        benRecord.id,
      ]);

      const managerList = await f.send("get", `/assignments?pathId=${path.id}`, { actor: "mia" });
      expect(managerList.body).toMatchObject({ total: 1, access: { canManage: false } });
      expect(managerList.body.items[0]).toMatchObject({ id: lenaRecord.id, mine: false });
      expect((await f.send("get", `/assignments/${lenaRecord.id}`, { actor: "mia" })).status).toBe(
        200
      );
      expect((await f.send("get", `/assignments/${benRecord.id}`, { actor: "mia" })).status).toBe(
        404
      );
      expect((await h.detail(lenaRecord.id, "mia")).access).toEqual({
        canAttest: false,
        canConfirm: false,
        canWithdraw: false,
      });

      // Staff and the reviewer have no list of other people's records.
      for (const actor of ["lena", "ben", "rita", "reader", "recordsOnly"] as const) {
        expect((await f.send("get", "/assignments", { actor })).status).toBe(403);
        expect((await f.send("get", "/assign-options", { actor })).status).toBe(403);
      }
      expect((await f.send("get", `/assignments/${benRecord.id}`, { actor: "lena" })).status).toBe(
        404
      );
      expect(
        (await f.send("get", `/assignments/${lenaRecord.id}`, { actor: "reader" })).status
      ).toBe(404);

      const mine = await f.send("get", "/my-training", { actor: "lena" });
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({ staffLinked: true, toConfirm: [] });
      expect(mine.body.items.find((item: ItemBody) => item.id === lenaRecord.id)).toMatchObject({
        mine: true,
        status: "notStarted",
        dueDate: "2027-01-20",
      });
      expect(mine.body.items.map((item: ItemBody) => item.id)).not.toContain(benRecord.id);

      // The reviewer sees the record once it waits for them, and only then.
      const reviewerBefore = await f.send("get", "/my-training", { actor: "rita" });
      expect(reviewerBefore.body.toConfirm).toEqual([]);
      await h.attestAll(lenaRecord, "lena");
      const reviewerAfter = await f.send("get", "/my-training", { actor: "rita" });
      expect(reviewerAfter.body.toConfirm.map((item: ItemBody) => item.id)).toEqual([
        lenaRecord.id,
      ]);
      expect(reviewerAfter.body.items).toEqual([]);

      // An account without a staff profile has no training and says so.
      const unlinked = await f.send("get", "/my-training", { actor: "colleague" });
      expect(unlinked.body).toMatchObject({ staffLinked: false, items: [], toConfirm: [] });
      expect((await f.send("get", "/my-training", { actor: "bystander" })).status).toBe(403);
    });

    it("filters records by status, person and overdue date", async () => {
      const path = await h.publishedPath();
      const late = await h.assigned(path.id, lena, "2027-01-02");
      const done = await h.attestAll(await h.assigned(path.id, ben), "owner");
      const gone = await h.assigned(path.id, mia);
      await h.command("withdraw", gone);
      const ids = async (query: string) =>
        (await f.send("get", `/assignments?pathId=${path.id}&${query}`)).body.items.map(
          (item: ItemBody) => item.id
        );
      expect(await ids("status=open")).toEqual([late.id]);
      expect(await ids("status=overdue")).toEqual([late.id]);
      expect(await ids("status=completed")).toEqual([done.id]);
      expect(await ids("status=withdrawn")).toEqual([gone.id]);
      expect((await ids("status=all")).sort()).toEqual([late.id, done.id, gone.id].sort());
      expect(await ids(`status=all&staffId=${ben}`)).toEqual([done.id]);
      expect((await h.detail(late.id)).overdue).toBe(true);
      for (const query of ["status=failed", "pageSize=0", "grade=A"]) {
        expect((await f.send("get", `/assignments?${query}`)).status).toBe(400);
      }

      const options = await f.send("get", "/assign-options");
      expect(options.status).toBe(200);
      expect(
        options.body.paths.find((entry: { id: string }) => entry.id === path.id)
      ).toMatchObject({
        name: path.name,
        stepCount: 1,
        reviewer: null,
      });
      const staffNames = options.body.staff.map(
        (entry: { displayName: string }) => entry.displayName
      );
      expect(staffNames).toEqual([...staffNames].sort());
      expect(staffNames).toEqual(expect.arrayContaining(["Lena Example", "Ben Example"]));
    });

    it("keeps records inside their workspace and tenant", async () => {
      const path = await h.publishedPath();
      const record = await h.assigned(path.id, lena);
      const attempts = [
        { actor: "outsider" },
        { actor: "owner", workspaceId: f.workspaceA2 },
        { actor: "lena", workspaceId: f.workspaceA2 },
      ] as const;
      for (const options of attempts) {
        expect((await f.send("get", `/assignments/${record.id}`, options)).status).toBe(404);
        for (const route of [
          `/assignments/${record.id}/withdraw`,
          `/assignments/${record.id}/confirm`,
          `/assignments/${record.id}/steps/${record.steps[0].step.id}/attest`,
        ]) {
          const response = await f.send("post", route, {
            ...options,
            body: {
              version: record.version,
              ...(route.endsWith("/attest") && { procedureVersion: null }),
            },
          });
          expect(response.status).toBe(404);
        }
      }
      expect((await h.assign(path.id, [lena], { actor: "outsider" })).status).toBe(404);
      const elsewhere = await f.send("get", "/assignments", { workspaceId: f.workspaceA2 });
      expect(elsewhere.body.total).toBe(0);
      // A tenant id or workspace id in the body changes nothing and is refused as unknown input.
      const forged = await f.send("post", "/assignments", {
        actor: "outsider",
        body: { pathId: path.id, staffIds: [lena], tenantId: f.tenantA, workspaceId: f.workspaceA },
      });
      expect(forged.status).toBe(400);
      expect((await h.detail(record.id)).version).toBe(record.version);
    });

    it("refuses every route while the app is disabled for the tenant", async () => {
      const path = await h.publishedPath();
      const record = await h.assigned(path.id, lena);
      await f.setEnabled(f.tenantA, false);
      try {
        expect((await f.send("get", "/my-training", { actor: "lena" })).status).toBe(403);
        expect((await f.send("get", "/assignments")).status).toBe(403);
        expect((await f.send("get", `/assignments/${record.id}`)).status).toBe(403);
        expect((await h.assign(path.id, [ben])).status).toBe(403);
        expect((await h.attest(record, record.steps[0].step.id, "lena")).status).toBe(403);
      } finally {
        await f.setEnabled(f.tenantA, true);
      }
    });

    it("queues the task at once when the training is already due and creates it once", async () => {
      const path = await h.publishedPath();
      const response = await h.assign(path.id, [lena], { dueDate: "2027-01-04", language: "de" });
      const id = (response.body as AssignBody).items[0].id;
      expect((await h.detail(id)).followUp).toEqual({ status: "scheduled", taskId: null });
      const [event] = await pending(id);
      // Due already, so it is available now and does not wait for 06:00 UTC on the due date.
      expect(event.availableAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
      await deliver(id);
      const { record, task } = await tasksFor(id);
      expect(record?.followUp.status).toBe("created");
      expect(task).toMatchObject({
        title: "Zugewiesene Schulung abschließen, fällig am 2027-01-04",
        ownerStaffId: lena,
        dueAt: "2027-01-04T12:00:00.000Z",
      });
      expect(await followUpAudit(id)).toEqual(["learning.assignment.follow-up-created"]);

      // Tasks links back to the training record and re-checks access on every read.
      const taskId = record?.followUp.taskId as string;
      const forLena = await f.taskContext.get(taskId, f.contextOf("lena"));
      expect(forLena.sources).toEqual([{ kind: "training", id, status: "available" }]);
      expect((await h.detail(id, "lena")).followUp).toEqual({ status: "created", taskId });
      // Mia sees her report's record but not Lena's task, so its id is not disclosed.
      expect((await h.detail(id, "mia")).followUp).toEqual({ status: "created", taskId: null });

      // Assigning again adds neither a record nor a task.
      const before = (await tasksFor(id)).all.length;
      await h.assign(path.id, [lena], { dueDate: "2027-01-04" });
      await deliver(id);
      expect((await tasksFor(id)).all).toHaveLength(before);
    });

    it("gives reopened training a task for its new due date and keeps it for the same one", async () => {
      const path = await h.publishedPath();
      const first = await h.assigned(path.id, lena, "2027-01-04");
      await deliver(first.id);
      const before = await tasksFor(first.id);
      expect(before.task).toMatchObject({ dueAt: "2027-01-04T12:00:00.000Z" });

      const reopen = async (dueDate: string) => {
        expect((await h.command("withdraw", await h.detail(first.id))).status).toBe(201);
        expect((await h.assign(path.id, [lena], { dueDate })).body).toMatchObject({ created: 1 });
        return (await h.detail(first.id)).followUp;
      };
      expect(await reopen("2027-01-04")).toMatchObject({
        status: "created",
        taskId: before.task?.id,
      });
      expect((await reopen("2027-01-03")).status).toBe("scheduled");
      await deliver(first.id);
      const after = await tasksFor(first.id);
      expect(after.all).toHaveLength(before.all.length + 1);
      expect(after.task?.id).not.toBe(before.task?.id);
      expect(after.task).toMatchObject({ dueAt: "2027-01-03T12:00:00.000Z" });
    });

    it("asks nothing of a person whose reopened training only waits for the reviewer", async () => {
      const path = await h.publishedPath([h.link()], rita);
      const done = await h.attestAll(await h.assigned(path.id, lena), "lena");
      expect(done.status).toBe("awaitingConfirmation");
      expect((await h.command("withdraw", done)).status).toBe(201);
      await h.assign(path.id, [lena], { dueDate: "2027-01-04" });
      expect(await h.detail(done.id)).toMatchObject({
        status: "awaitingConfirmation",
        followUp: { status: "none", taskId: null },
      });
      expect(await pending(done.id)).toEqual([]);
    });

    it("schedules the follow-up for the due date and creates it once on delivery", async () => {
      const path = await h.publishedPath();
      const record = await h.assigned(path.id, lena, "2027-02-10");
      expect(record.followUp).toEqual({ status: "scheduled", taskId: null });
      const [event] = await pending(record.id);
      expect(event.availableAt.toISOString()).toBe("2027-02-10T06:00:00.000Z");
      expect(event.payload).toEqual({
        workspaceId: f.workspaceA,
        assignmentId: record.id,
        dueDate: "2027-02-10",
      });
      const before = (await tasksFor(record.id)).all.length;

      f.setNow("2027-02-10T06:00:05.000Z");
      try {
        // A worker may deliver the same event more than once, also at the same time.
        await Promise.all([1, 2, 3].map(() => f.followUps.deliverDue(f.tenantA, event.payload)));
        await f.followUps.deliverDue(f.tenantA, event.payload);
      } finally {
        f.setNow(TODAY);
      }
      const after = await tasksFor(record.id);
      expect(after.all).toHaveLength(before + 1);
      expect(after.record?.followUp.status).toBe("created");
      expect(after.task).toMatchObject({ ownerStaffId: lena, dueAt: "2027-02-10T12:00:00.000Z" });
      expect(await followUpAudit(record.id)).toEqual(["learning.assignment.follow-up-created"]);
      // Another workspace or tenant in the event finds nothing.
      await f.followUps.deliverDue(f.tenantB, event.payload);
      await f.followUps.deliverDue(f.tenantA, { ...event.payload, workspaceId: f.workspaceA2 });
      expect((await tasksFor(record.id)).all).toHaveLength(before + 1);
      await expect(
        f.followUps.deliverDue(f.tenantA, { assignmentId: record.id })
      ).rejects.toThrow();
    });

    it("creates no task for training that was completed or withdrawn before it was due", async () => {
      const path = await h.publishedPath();
      const completed = await h.assigned(path.id, lena, "2027-02-10");
      const withdrawn = await h.assigned(path.id, ben, "2027-02-10");
      const events = [...(await pending(completed.id)), ...(await pending(withdrawn.id))];
      const done = await h.attestAll(completed, "lena");
      expect(done.followUp.status).toBe("none");
      expect((await h.command("withdraw", withdrawn)).body.followUp.status).toBe("none");
      const before = (await f.taskRepo.list(scope())).length;
      for (const event of events) {
        await f.followUps.deliverDue(f.tenantA, event.payload);
      }
      expect(await f.taskRepo.list(scope())).toHaveLength(before);

      // Reopened with a new date: the old event is stale, the new one creates the task.
      await h.assign(path.id, [ben], { dueDate: "2027-03-15" });
      const all = await pending(withdrawn.id);
      expect(all.map((event) => event.payload.dueDate).sort()).toEqual([
        "2027-02-10",
        "2027-03-15",
      ]);
      for (const event of all.filter((entry) => entry.payload.dueDate === "2027-02-10")) {
        await f.followUps.deliverDue(f.tenantA, event.payload);
      }
      expect(await f.taskRepo.list(scope())).toHaveLength(before);
      for (const event of all.filter((entry) => entry.payload.dueDate === "2027-03-15")) {
        await f.followUps.deliverDue(f.tenantA, event.payload);
      }
      expect(await f.taskRepo.list(scope())).toHaveLength(before + 1);
    });

    it("keeps the assignment and marks the follow-up blocked when Tasks refuses it", async () => {
      const path = await h.publishedPath();
      // This owner may assign training but may not create tasks.
      const now = await h.assign(path.id, [lena], {
        actor: "ownerWithoutTasks",
        dueDate: "2027-01-04",
      });
      expect(now.status).toBe(201);
      const nowId = (now.body as AssignBody).items[0].id;
      await deliver(nowId);
      const blocked = await h.detail(nowId);
      expect(blocked).toMatchObject({
        status: "notStarted",
        followUp: { status: "blocked", taskId: null },
      });

      const later = await h.assign(path.id, [ben], {
        actor: "ownerWithoutTasks",
        dueDate: "2027-02-10",
      });
      const id = (later.body as AssignBody).items[0].id;
      const before = (await f.taskRepo.list(scope())).length;
      const [event] = await pending(id);
      await f.followUps.deliverDue(f.tenantA, event.payload);
      expect((await h.detail(id)).followUp).toEqual({ status: "blocked", taskId: null });
      expect(await f.taskRepo.list(scope())).toHaveLength(before);
      expect(await followUpAudit(id)).toEqual(["learning.assignment.follow-up-blocked"]);

      // The assigner lost the right to assign before the due date: nothing is created for them.
      const third = await h.assigned(path.id, mia, "2027-02-10");
      const [dueEvent] = await pending(third.id);
      await f.setEnabled(f.tenantA, false);
      try {
        await f.followUps.deliverDue(f.tenantA, dueEvent.payload);
      } finally {
        await f.setEnabled(f.tenantA, true);
      }
      expect((await h.detail(third.id)).followUp.status).toBe("blocked");
      expect(await f.taskRepo.list(scope())).toHaveLength(before);
    });

    it("answers for Tasks whether a person may open a linked training record", async () => {
      const path = await h.publishedPath();
      const { id } = await h.assigned(path.id, lena, "2027-01-04");
      await deliver(id);
      const record: DetailBody = await h.detail(id);
      const taskId = record.followUp.taskId as string;
      expect(taskId).toEqual(expect.any(String));
      const owner = await f.taskContext.get(taskId, f.contextOf("owner"));
      expect(owner.sources[0]).toMatchObject({ kind: "training", status: "available" });
      // A made-up record id cannot be linked to a task.
      await expect(
        f.taskContext.createFollowUp(
          {
            task: { title: "Follow up", ownerStaffId: lena, dueAt: "2027-01-05T12:00:00.000Z" },
            source: { kind: "training", id: randomUUID() },
          },
          randomUUID(),
          f.contextOf("owner")
        )
      ).rejects.toThrow("Source unavailable");
    });
  }
);
