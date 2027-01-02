import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import {
  LEARNING_LIMITS,
  TrainingAssignmentDueEvent,
  type TrainingOverview as OverviewBody,
  type TrainingOverviewPerson as PersonBody,
  type TrainingPathOverview as PathOverviewBody,
} from "@corely/contracts";
import { assignmentsFixture, type AssignmentsFixture } from "./assignments-fixture";
import {
  assignmentHelpers,
  type Actor,
  type AssignBody,
  type DetailBody,
  type ItemBody,
} from "./assignments-test-helpers";
import { learningTestDatabase, type PathBody } from "./learning-fixture";

const url = learningTestDatabase();

describe.skipIf(!url)(
  "Training overview, re-attestation and export against disposable PostgreSQL",
  { timeout: 120000 },
  () => {
    let prisma: PrismaService;
    let f: AssignmentsFixture;
    let lena: string;
    let ben: string;
    let mia: string;
    let cara: string;
    const h = assignmentHelpers(() => f);
    const scope = () => ({ tenantId: f.tenantA, workspaceId: f.workspaceA });
    const names = (people: PersonBody[]) =>
      people.map((person) => person.assignment.staff.displayName);
    const pathOverview = async (pathId: string, actor: Actor = "owner") => {
      const response = await f.send("get", `/overview/${pathId}`, { actor });
      expect(response.status).toBe(200);
      return response.body as PathOverviewBody;
    };
    const ask = (
      path: PathBody,
      stepId: string,
      body: object,
      options: { actor?: Actor; key?: string } = {}
    ) => f.send("post", `/paths/${path.id}/steps/${stepId}/reattestation`, { ...options, body });
    const auditActions = async (entityId: string) =>
      (
        await prisma.auditLog.findMany({
          where: { tenantId: f.tenantA, entityId },
          orderBy: { createdAt: "asc" },
        })
      ).map((row) => ({
        action: row.action,
        details: JSON.parse(row.details ?? "{}") as Record<string, unknown>,
      }));
    /** Delivers every queued follow-up event of the record, as the outbox runner does. */
    const deliver = async (assignmentId: string) => {
      const events = await prisma.outboxEvent.findMany({
        where: {
          tenantId: f.tenantA,
          eventType: TrainingAssignmentDueEvent,
          payloadJson: { contains: assignmentId },
        },
      });
      for (const event of events) {
        await f.followUps.deliverDue(f.tenantA, JSON.parse(event.payloadJson));
      }
    };
    /** A procedure path where Lena completed on version 1 and the procedure was published again. */
    async function changedPath(dueDate: string | null = null) {
      const procedureId = await f.publishedProcedure(`Opening ${randomUUID().slice(0, 6)}`);
      const path = await h.publishedPath([h.procedure(procedureId), h.link()]);
      const assigned = await h.assigned(path.id, lena, dueDate);
      await deliver(assigned.id);
      const record = await h.attestAll(await h.detail(assigned.id), "lena");
      expect(record.status).toBe("completed");
      await f.republishProcedure(procedureId, "Opening checklist (revised)");
      return { path, procedureId, record, stepId: record.steps[0].step.id };
    }

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await assignmentsFixture(prisma);
      mia = await f.addStaff("Mia Team Lead", { actor: "mia" });
      lena = await f.addStaff("Lena Example", { actor: "lena", managerStaffId: mia });
      ben = await f.addStaff("Ben Example", { actor: "ben" });
      cara = await f.addStaff("Cara Example");
    });
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    it("shows per path who completed, who is in progress and who is overdue", async () => {
      const path = await h.publishedPath([h.link()]);
      await h.assigned(path.id, lena, "2027-01-02");
      await h.assigned(path.id, ben, "2027-02-01");
      const done = await h.attestAll(await h.assigned(path.id, cara), "owner");
      expect(done.status).toBe("completed");
      // Withdrawn training is in no group.
      const withdrawn = await h.assigned(path.id, mia);
      expect((await h.command("withdraw", withdrawn)).status).toBe(201);

      const view = await pathOverview(path.id);
      expect(view).toMatchObject({
        path: { id: path.id, stepCount: 1 },
        counts: { assigned: 3, completed: 1, inProgress: 1, overdue: 1 },
        changedSteps: [],
        formerStaffRecords: 0,
        asOf: "2027-01-04",
        access: { canManage: true },
      });
      expect(names(view.overdue)).toEqual(["Lena Example"]);
      expect(names(view.inProgress)).toEqual(["Ben Example"]);
      expect(names(view.completed)).toEqual(["Cara Example"]);
      expect(view.overdue[0].assignment).toMatchObject({ overdue: true, status: "notStarted" });

      const list = await f.send("get", "/overview");
      expect(list.status).toBe(200);
      const body = list.body as OverviewBody;
      expect(body.access).toEqual({ canManage: true });
      expect(body.items.find((item) => item.path.id === path.id)?.counts).toEqual(view.counts);
      // A training owner also sees a published path nobody was assigned yet.
      const unassigned = await h.publishedPath([h.link()]);
      const again = (await f.send("get", "/overview")).body as OverviewBody;
      expect(again.items.find((item) => item.path.id === unassigned.id)?.counts).toEqual({
        assigned: 0,
        completed: 0,
        inProgress: 0,
        overdue: 0,
      });
    });

    it("limits the overview to the records a reader may see", async () => {
      const shared = await h.publishedPath([h.link()]);
      await h.assigned(shared.id, lena, "2027-01-02");
      await h.assigned(shared.id, ben);
      const benOnly = await h.publishedPath([h.link()]);
      await h.assigned(benOnly.id, ben);

      // A manager sees direct reports only, and only the paths they were assigned.
      const managerView = await pathOverview(shared.id, "mia");
      expect(managerView.counts).toEqual({ assigned: 1, completed: 0, inProgress: 0, overdue: 1 });
      expect(names(managerView.overdue)).toEqual(["Lena Example"]);
      expect(managerView.access).toEqual({ canManage: false });
      const managerList = (await f.send("get", "/overview", { actor: "mia" })).body as OverviewBody;
      const listed = managerList.items.map((item) => item.path.id);
      expect(listed).toContain(shared.id);
      expect(listed).not.toContain(benOnly.id);
      expect((await f.send("get", `/overview/${benOnly.id}`, { actor: "mia" })).status).toBe(404);

      // Staff, a reviewer-less reader and records.manage without paths.read get no overview.
      for (const actor of ["lena", "ben", "reader", "recordsOnly", "bystander"] as const) {
        expect((await f.send("get", "/overview", { actor })).status).toBe(403);
        expect((await f.send("get", `/overview/${shared.id}`, { actor })).status).toBe(403);
        expect((await f.send("get", "/overview/csv", { actor })).status).toBe(403);
      }

      // Another workspace and another tenant see none of it.
      const elsewhere = await f.send("get", `/overview/${shared.id}`, {
        workspaceId: f.workspaceA2,
      });
      expect(elsewhere.status).toBe(404);
      expect((await f.send("get", `/overview/${shared.id}`, { actor: "outsider" })).status).toBe(
        404
      );
      const foreign = (await f.send("get", "/overview", { actor: "outsider" }))
        .body as OverviewBody;
      expect(foreign.items.map((item) => item.path.id)).not.toContain(shared.id);
      // A draft and an unknown path have no overview.
      const draft = await f.send("post", "/paths", { body: { name: "Draft path", steps: [] } });
      expect((await f.send("get", `/overview/${draft.body.id}`)).status).toBe(404);
      expect((await f.send("get", `/overview/${randomUUID()}`)).status).toBe(404);
    });

    it("marks completions made on an older version without changing them", async () => {
      const { path, record, stepId } = await changedPath();
      // Cara completes after the procedure was published again.
      const current = await h.attestAll(await h.assigned(path.id, cara), "owner");

      const lenaView = await h.detail(record.id);
      expect(lenaView.status).toBe("completed");
      expect(lenaView.steps[0]).toMatchObject({
        step: { procedureVersion: 2 },
        done: { procedureVersion: 1, olderVersion: true },
        earlier: [],
      });
      // A link has no version to compare.
      expect(lenaView.steps[1].done?.olderVersion).toBe(false);
      expect((await h.detail(current.id)).steps[0].done).toMatchObject({
        procedureVersion: 2,
        olderVersion: false,
      });
      // Mia cannot open the procedure, so she is told nothing about its versions.
      expect((await h.detail(record.id, "mia")).steps[0].done?.olderVersion).toBe(false);

      const view = await pathOverview(path.id);
      expect(view.changedSteps).toEqual([
        {
          stepId,
          title: "Opening checklist (revised)",
          publishedVersion: 2,
          olderCompletions: 1,
        },
      ]);
      expect(view.counts).toMatchObject({ completed: 2, inProgress: 0 });
      expect(
        Object.fromEntries(
          view.completed.map((person) => [
            person.assignment.staff.displayName,
            person.olderVersionSteps,
          ])
        )
      ).toEqual({ "Lena Example": 1, "Cara Example": 0 });
      expect((await pathOverview(path.id, "mia")).changedSteps).toEqual([]);
    });

    it("reopens the step only when the training owner asks, and keeps the earlier completion", async () => {
      const { path, record, stepId } = await changedPath();
      const current = await h.attestAll(await h.assigned(path.id, cara), "owner");
      const started = await h.assigned(path.id, ben);

      // Only a training owner may ask, and only against the version they saw.
      for (const actor of ["mia", "lena", "reader", "recordsOnly"] as const) {
        expect((await ask(path, stepId, { procedureVersion: 2 }, { actor })).status).toBe(403);
      }
      const stale = await ask(path, stepId, { procedureVersion: 1 });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("Learning:PROCEDURE_VERSION_CHANGED");
      const linkStep = await ask(path, record.steps[1].step.id, { procedureVersion: 2 });
      expect(linkStep.status).toBe(400);
      expect(linkStep.body.code).toBe("Learning:STEP_NOT_FOUND");
      expect((await ask(path, stepId, { procedureVersion: 0 })).status).toBe(400);
      expect(
        (await ask({ ...path, id: randomUUID() }, stepId, { procedureVersion: 2 })).status
      ).toBe(404);
      expect((await h.detail(record.id)).status).toBe("completed");

      const key = randomUUID();
      const asked = await ask(path, stepId, { procedureVersion: 2 }, { key });
      expect(asked.status).toBe(201);
      expect(asked.body).toEqual({ requested: 1, remaining: 0 });

      const reopened = await h.detail(record.id);
      expect(reopened).toMatchObject({
        status: "inProgress",
        completedAt: null,
        reattestationOpen: true,
        dueDate: null,
        progress: { done: 1, total: 2 },
        reattestation: {
          requestedBy: { userId: f.users.owner },
          completedBefore: record.completedAt,
        },
        access: { canAttest: true },
      });
      expect(reopened.steps[0].done).toBeNull();
      expect(reopened.steps[0].earlier).toMatchObject([
        { procedureVersion: 1, attestedAt: record.steps[0].done?.attestedAt },
      ]);
      // Whoever was on the current version or had not done the step is left alone.
      expect((await h.detail(current.id)).version).toBe(current.version);
      expect((await h.detail(started.id)).version).toBe(started.version);

      // A retry returns the first answer and changes nothing; the key fits one request only.
      const retried = await ask(path, stepId, { procedureVersion: 2 }, { key });
      expect(retried.body).toEqual({ requested: 1, remaining: 0 });
      expect((await h.detail(record.id)).version).toBe(reopened.version);
      const reused = await ask(
        path,
        stepId,
        { procedureVersion: 2, dueDate: "2027-02-01" },
        { key }
      );
      expect(reused.status).toBe(409);
      expect(reused.body.code).toBe("Learning:IDEMPOTENCY_KEY_REUSED");
      // Asking again finds nobody left.
      expect((await ask(path, stepId, { procedureVersion: 2 })).body).toEqual({
        requested: 0,
        remaining: 0,
      });

      const view = await pathOverview(path.id);
      expect(view.changedSteps).toEqual([]);
      expect(names(view.inProgress).sort()).toEqual(["Ben Example", "Lena Example"]);
      const mine = await f.send("get", "/my-training", { actor: "lena" });
      expect(
        mine.body.items.find((item: ItemBody) => item.id === record.id)?.reattestationOpen
      ).toBe(true);

      // Lena marks the step as done again, now on version 2.
      const again = await h.attest(reopened, stepId, "lena");
      expect(again.status).toBe(201);
      const completed = again.body as DetailBody;
      expect(completed).toMatchObject({ status: "completed", reattestationOpen: false });
      expect(completed.steps[0]).toMatchObject({
        done: { procedureVersion: 2, olderVersion: false },
        earlier: [{ procedureVersion: 1 }],
      });
      expect(completed.reattestation?.completedBefore).toBe(record.completedAt);

      expect(
        (await auditActions(record.id)).find(
          (row) => row.action === "learning.assignment.reattestation-requested"
        )?.details
      ).toMatchObject({ stepId, procedureVersion: 2, earlierVersion: 1, staffId: lena });
      const pathAudit = (await auditActions(path.id)).filter(
        (row) => row.action === "learning.path.reattestation-requested"
      );
      expect(pathAudit.map((row) => row.details.requested)).toEqual([1, 0]);
      // Audit rows hold ids and numbers, no names or titles.
      expect(JSON.stringify(pathAudit)).not.toContain("Opening");
    });

    it("reopens many records once when the same request arrives in parallel", async () => {
      const { path, stepId, record } = await changedPath();
      const key = randomUUID();
      const results = await Promise.all(
        Array.from({ length: 4 }, () => ask(path, stepId, { procedureVersion: 2 }, { key }))
      );
      expect(results.map((result) => result.status)).toEqual([201, 201, 201, 201]);
      expect(results.map((result) => result.body.requested)).toEqual([1, 1, 1, 1]);
      const stored = await f.repo.getAssignment(scope(), record.id);
      expect(stored?.earlierCompletions).toHaveLength(1);
      expect(stored?.version).toBe(record.version + 1);
    });

    it("rolls the request back when the audit write fails", async () => {
      const { path, stepId, record } = await changedPath();
      f.failNextAuditWrite();
      expect((await ask(path, stepId, { procedureVersion: 2 })).status).toBe(500);
      const stored = await f.repo.getAssignment(scope(), record.id);
      expect(stored).toMatchObject({ version: record.version, earlierCompletions: [] });
      expect(stored?.completedAt).toBe(record.completedAt);
    });

    it("arranges a new follow-up for the new due date", async () => {
      // Lena's first task was created when the training fell due and the training is complete.
      const { path, stepId, record } = await changedPath("2027-01-04");
      const first = (await f.repo.getAssignment(scope(), record.id))?.followUp;
      expect(first).toMatchObject({ status: "created" });

      // Due today: a second task, because the first one belongs to the earlier round.
      expect((await ask(path, stepId, { procedureVersion: 2, dueDate: "2027-01-04" })).status).toBe(
        201
      );
      expect((await f.repo.getAssignment(scope(), record.id))?.followUp.status).toBe("scheduled");
      await deliver(record.id);
      const second = await f.repo.getAssignment(scope(), record.id);
      expect(second).toMatchObject({ dueDate: "2027-01-04", followUp: { status: "created" } });
      expect(second?.followUp.taskId).not.toBe(first?.taskId);
      const tasks = (await f.taskRepo.list(scope())).map((task) => task.id);
      expect(tasks).toEqual(expect.arrayContaining([first?.taskId, second?.followUp.taskId]));

      // A later date is scheduled through the outbox and delivered once.
      const later = await changedPath();
      expect(
        (await ask(later.path, later.stepId, { procedureVersion: 2, dueDate: "2027-03-01" })).status
      ).toBe(201);
      expect(await f.repo.getAssignment(scope(), later.record.id)).toMatchObject({
        dueDate: "2027-03-01",
        followUp: { status: "scheduled", taskId: null },
      });
      const events = (
        await prisma.outboxEvent.findMany({
          where: { tenantId: f.tenantA, eventType: TrainingAssignmentDueEvent },
        })
      )
        .map((event) => JSON.parse(event.payloadJson) as { assignmentId: string; dueDate: string })
        .filter((payload) => payload.assignmentId === later.record.id);
      expect(events).toEqual([
        { workspaceId: f.workspaceA, assignmentId: later.record.id, dueDate: "2027-03-01" },
      ]);
      f.setNow("2027-03-01T06:00:00.000Z");
      try {
        await f.followUps.deliverDue(f.tenantA, events[0]);
        await f.followUps.deliverDue(f.tenantA, events[0]);
      } finally {
        f.setNow("2027-01-04T10:00:00.000Z");
      }
      expect((await f.repo.getAssignment(scope(), later.record.id))?.followUp.status).toBe(
        "created"
      );
    });

    it("creates the new task for the training owner who asked, not for whoever assigned", async () => {
      // The person who assigned the training may no longer create tasks.
      const procedureId = await f.publishedProcedure("Cash count");
      const path = await h.publishedPath([h.procedure(procedureId)]);
      const response = await h.assign(path.id, [lena], {
        actor: "ownerWithoutTasks",
        dueDate: "2027-01-04",
      });
      const { id } = (response.body as AssignBody).items[0];
      await deliver(id);
      const blocked = await h.detail(id);
      expect(blocked.followUp.status).toBe("blocked");
      const stepId = blocked.steps[0].step.id;
      expect((await h.attest(blocked, stepId, "lena")).body.status).toBe("completed");
      await f.republishProcedure(procedureId, "Cash count (revised)");

      const asked = await ask(path, stepId, { procedureVersion: 2, dueDate: "2027-01-04" });
      expect(asked.body).toEqual({ requested: 1, remaining: 0 });
      await deliver(id);
      expect((await h.detail(id)).followUp).toEqual({
        status: "created",
        taskId: expect.any(String),
      });
      const created = await prisma.auditLog.findFirst({
        where: {
          tenantId: f.tenantA,
          entityId: id,
          action: "learning.assignment.follow-up-created",
        },
      });
      expect(created?.actorUserId).toBe(f.users.owner);
    });

    it("asks a full batch again in one request, also when it is already due", async () => {
      const batch = LEARNING_LIMITS.reattestationBatch;
      const procedureId = await f.publishedProcedure("Evacuation");
      const path = await h.publishedPath([h.procedure(procedureId)]);
      const [step] = path.steps;
      const staff: string[] = [];
      for (let index = 0; index <= batch; index += 1) {
        staff.push(await f.addStaff(`Crew ${index}`));
      }
      try {
        for (let from = 0; from < staff.length; from += LEARNING_LIMITS.assignStaffMax) {
          const some = staff.slice(from, from + LEARNING_LIMITS.assignStaffMax);
          expect((await h.assign(path.id, some)).status).toBe(201);
        }
        // Everyone completed on version 1. Stored directly: 201 requests add nothing here.
        const at = "2027-01-04T10:00:00.000Z";
        const records = (await f.repo.listAssignments(scope())).filter(
          (entry) => entry.pathId === path.id
        );
        await f.repo.transaction(scope(), (tx) =>
          f.repo.updateAssignments(
            scope(),
            records.map((entry) => ({
              ...entry,
              version: entry.version + 1,
              completedAt: at,
              completions: [
                {
                  stepId: step.id,
                  attestedByUserId: f.users.owner,
                  attestedAt: at,
                  procedureVersion: 1,
                },
              ],
            })),
            tx
          )
        );
        await f.republishProcedure(procedureId, "Evacuation (revised)");

        const body = { procedureVersion: 2, dueDate: "2027-01-04" };
        const started = performance.now();
        const asked = await ask(path, step.id, body);
        console.info(`Re-attestation of ${batch}: ${Math.round(performance.now() - started)} ms`);
        expect(asked.status).toBe(201);
        expect(asked.body).toEqual({ requested: batch, remaining: 1 });
        expect((await ask(path, step.id, body)).body).toEqual({ requested: 1, remaining: 0 });
        const stored = (await f.repo.listAssignments(scope())).filter(
          (entry) => entry.pathId === path.id
        );
        expect(stored).toHaveLength(batch + 1);
        expect(
          stored.every(
            (entry) =>
              entry.version === 3 &&
              entry.completedAt === null &&
              entry.earlierCompletions.length === 1 &&
              entry.followUp.status === "scheduled"
          )
        ).toBe(true);
      } finally {
        for (const staffId of staff) {
          await f.archiveStaff(staffId);
        }
      }
    });

    it("leaves staff who have left out of outstanding lists and keeps their history", async () => {
      const dan = await f.addStaff("Dan Former");
      const eve = await f.addStaff("Eve Former");
      const open = await h.publishedPath([h.link()]);
      const overdue = await h.assigned(open.id, dan, "2027-01-02");
      const scheduled = await h.assigned(open.id, eve, "2027-02-01");
      await h.assigned(open.id, ben, "2027-01-02");
      const procedureId = await f.publishedProcedure("Closing checklist");
      const finished = await h.publishedPath([h.procedure(procedureId)]);
      const history = await h.attestAll(await h.assigned(finished.id, dan), "owner");
      expect(names((await pathOverview(open.id)).overdue)).toEqual(["Ben Example", "Dan Former"]);

      await f.archiveStaff(dan);
      await f.archiveStaff(eve);

      const list = async (query: string) =>
        ((await f.send("get", `/assignments?${query}`)).body.items as ItemBody[]).map(
          (item) => item.staff.displayName
        );
      expect(await list(`pathId=${open.id}&status=open`)).toEqual(["Ben Example"]);
      expect(await list(`pathId=${open.id}&status=overdue`)).toEqual(["Ben Example"]);
      // The records are kept: they are under "all", and a completed one stays completed.
      expect((await list(`pathId=${open.id}&status=all`)).sort()).toEqual([
        "Ben Example",
        "Dan Former",
        "Eve Former",
      ]);
      expect(await list(`pathId=${finished.id}&status=completed`)).toEqual(["Dan Former"]);
      const kept = await h.detail(overdue.id);
      expect(kept).toMatchObject({
        staff: { archived: true },
        overdue: false,
        dueDate: "2027-01-02",
      });
      expect((await h.detail(history.id)).steps[0].done).toMatchObject({ procedureVersion: 1 });

      const view = await pathOverview(open.id);
      expect(view.counts).toEqual({ assigned: 1, completed: 0, inProgress: 0, overdue: 1 });
      expect(names(view.overdue)).toEqual(["Ben Example"]);
      expect(view.formerStaffRecords).toBe(2);
      const csv = await f.send("get", `/overview/csv?pathId=${open.id}`);
      expect(csv.text).toContain("Ben Example");
      expect(csv.text).not.toContain("Former");

      // A changed procedure asks nothing of someone who has left.
      await f.republishProcedure(procedureId, "Closing checklist (revised)");
      const finishedView = await pathOverview(finished.id);
      expect(finishedView).toMatchObject({ changedSteps: [], formerStaffRecords: 1 });
      const asked = await ask(finished, history.steps[0].step.id, { procedureVersion: 2 });
      expect(asked.body).toEqual({ requested: 0, remaining: 0 });
      expect((await h.detail(history.id)).status).toBe("completed");

      // A follow-up that falls due after they left creates no task.
      f.setNow("2027-02-01T06:00:00.000Z");
      try {
        await f.followUps.deliverDue(f.tenantA, {
          workspaceId: f.workspaceA,
          assignmentId: scheduled.id,
          dueDate: "2027-02-01",
        });
      } finally {
        f.setNow("2027-01-04T10:00:00.000Z");
      }
      expect((await f.repo.getAssignment(scope(), scheduled.id))?.followUp).toEqual({
        status: "none",
        taskId: null,
      });
    });

    it("exports the overview for the permitted scope and records the export", async () => {
      const risky = await f.addStaff("=HYPERLINK(1)");
      const path = await h.publishedPath([h.link()]);
      await h.assigned(path.id, lena, "2027-01-02");
      await h.attestAll(await h.assigned(path.id, ben), "owner");
      await h.assigned(path.id, risky);
      const other = await h.publishedPath([h.link()]);
      await h.assigned(other.id, ben);

      const one = await f.send("get", `/overview/csv?pathId=${path.id}`);
      expect(one.status).toBe(200);
      expect(one.headers["content-type"]).toContain("text/csv");
      expect(one.headers["content-disposition"]).toBe(
        'attachment; filename="training-overview-2027-01-04.csv"'
      );
      expect(one.headers["cache-control"]).toContain("no-store");
      const lines = one.text.replace("\ufeff", "").split("\r\n");
      expect(lines[0]).toBe(
        '"Training path","Person","Group","Status","Steps done","Steps total","Due date","Assigned at","Completed at","Steps done on an older version","Asked to attest again at","Reviewer"'
      );
      expect(lines).toHaveLength(4);
      // Ordered by name; a name that looks like a formula is made harmless.
      expect(lines[1]).toContain(`"'=HYPERLINK(1)","inProgress","notStarted","0","1"`);
      expect(lines[2]).toContain('"Ben Example","completed","completed","1","1"');
      expect(lines[3]).toContain('"Lena Example","overdue","notStarted","0","1","2027-01-02"');

      // Without a path the export covers every published path in scope.
      const all = await f.send("get", "/overview/csv");
      expect(all.text).toContain(`"${path.name}"`);
      expect(all.text).toContain(`"${other.name}"`);

      // A manager exports direct reports only.
      const managed = await f.send("get", `/overview/csv?pathId=${path.id}`, { actor: "mia" });
      expect(managed.status).toBe(200);
      const managedLines = managed.text.split("\r\n");
      expect(managedLines).toHaveLength(2);
      expect(managedLines[1]).toContain('"Lena Example"');
      expect(
        (await f.send("get", `/overview/csv?pathId=${other.id}`, { actor: "mia" })).status
      ).toBe(404);
      expect((await f.send("get", "/overview/csv?pathId=nope")).status).toBe(400);
      expect((await f.send("get", "/overview/csv?unknown=1")).status).toBe(400);
      // Another tenant's export holds none of these rows.
      const foreign = await f.send("get", "/overview/csv", { actor: "outsider" });
      expect(foreign.text).not.toContain("Lena Example");

      const exported = (await auditActions(f.workspaceA)).filter(
        (row) => row.action === "learning.overview.exported"
      );
      expect(
        exported.map((row) => [row.details.scope, row.details.pathId, row.details.rows])
      ).toEqual(
        expect.arrayContaining([
          ["workspace", path.id, 3],
          ["reports", path.id, 1],
        ])
      );
      expect(JSON.stringify(exported)).not.toContain("Lena");
    });
  }
);
