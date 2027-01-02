import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { LEARNING_LIMITS } from "@corely/contracts";
import { assignmentsFixture, type AssignmentsFixture } from "./assignments-fixture";
import {
  assignmentHelpers,
  type AssignBody,
  type DetailBody,
  type ItemBody,
} from "./assignments-test-helpers";
import { learningTestDatabase } from "./learning-fixture";

const url = learningTestDatabase();

describe.skipIf(!url)(
  "Training assignments against disposable PostgreSQL",
  { timeout: 90000 },
  () => {
    let prisma: PrismaService;
    let f: AssignmentsFixture;
    let lena: string;
    let ben: string;
    let mia: string;
    let rita: string;
    const h = assignmentHelpers(() => f);
    const auditRows = (entityId: string) =>
      prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, entityId },
        orderBy: { createdAt: "asc" },
      });
    const storedAssignments = async () =>
      f.repo.listAssignments({ tenantId: f.tenantA, workspaceId: f.workspaceA });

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

    it("assigns a published path to several staff and records who assigned it", async () => {
      const path = await h.publishedPath();
      const response = await h.assign(path.id, [lena, ben]);
      expect(response.status).toBe(201);
      const body = response.body as AssignBody;
      expect(body).toMatchObject({ created: 2, existing: 0 });
      expect(body.items.map((item) => item.staff.displayName).sort()).toEqual([
        "Ben Example",
        "Lena Example",
      ]);
      expect(body.items[0]).toMatchObject({
        status: "notStarted",
        dueDate: null,
        overdue: false,
        progress: { done: 0, total: 1 },
        reviewer: null,
        path: { id: path.id, status: "published" },
      });
      const record = await h.detail(body.items[0].id);
      expect(record.assignedBy).toEqual({ userId: f.users.owner, name: "owner" });
      expect(record.followUp).toEqual({ status: "none", taskId: null });
      expect(record.access).toEqual({ canAttest: true, canConfirm: false, canWithdraw: true });
      const rows = await auditRows(record.id);
      expect(rows.map((row) => row.action)).toEqual(["learning.assignment.assigned"]);
      // Ids, versions and dates only: no names and no free text.
      expect(rows[0].details).toContain(record.staff.staffId);
      expect(rows[0].details).not.toMatch(/Example|Opening shift/);
    });

    it("keeps one record per path and person when assigned again", async () => {
      const path = await h.publishedPath();
      const first = (await h.assign(path.id, [lena])).body as AssignBody;
      const again = await h.assign(path.id, [lena, ben], { dueDate: "2027-06-01" });
      expect(again.status).toBe(201);
      const body = again.body as AssignBody;
      expect(body).toMatchObject({ created: 1, existing: 1 });
      const kept = body.items.find((item) => item.staff.staffId === lena);
      // The existing assignment is returned as it was: same id, version and no due date.
      expect(kept).toMatchObject({ id: first.items[0].id, version: 1, dueDate: null });
      const stored = (await storedAssignments()).filter((entry) => entry.pathId === path.id);
      expect(stored.map((entry) => entry.staffId).sort()).toEqual([ben, lena].sort());
      expect((await auditRows(first.items[0].id)).map((row) => row.action)).toEqual([
        "learning.assignment.assigned",
      ]);
    });

    it("creates a single record when the same assignment is sent in parallel", async () => {
      const path = await h.publishedPath();
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => h.assign(path.id, [lena]))
      );
      expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
      const bodies = responses.map((response) => response.body as AssignBody);
      expect(bodies.reduce((sum, body) => sum + body.created, 0)).toBe(1);
      expect(new Set(bodies.map((body) => body.items[0].id)).size).toBe(1);
      expect((await storedAssignments()).filter((entry) => entry.pathId === path.id)).toHaveLength(
        1
      );
    });

    it("replays a retried request and refuses a key reused for another command", async () => {
      const path = await h.publishedPath();
      const key = randomUUID();
      const first = await h.assign(path.id, [lena], { key });
      const retried = await h.assign(path.id, [lena], { key });
      expect(retried.status).toBe(201);
      // The retry reports the original outcome, not "already assigned".
      expect(retried.body).toMatchObject({ created: 1, existing: 0 });
      expect((retried.body as AssignBody).items[0].id).toBe((first.body as AssignBody).items[0].id);
      const reused = await h.assign(path.id, [ben], { key });
      expect(reused.status).toBe(409);
      expect(reused.body.code).toBe("Learning:IDEMPOTENCY_KEY_REUSED");
      expect((await storedAssignments()).filter((entry) => entry.pathId === path.id)).toHaveLength(
        1
      );

      const record = await h.detail((first.body as AssignBody).items[0].id);
      const attestKey = randomUUID();
      const send = () =>
        f.send("post", `/assignments/${record.id}/steps/${record.steps[0].step.id}/attest`, {
          actor: "lena",
          key: attestKey,
          body: { version: record.version, procedureVersion: null },
        });
      expect((await send()).status).toBe(201);
      const replayed = await send();
      expect(replayed.status).toBe(201);
      expect(replayed.body).toMatchObject({ status: "completed", version: record.version + 1 });
      expect(
        (await auditRows(record.id)).filter(
          (row) => row.action === "learning.assignment.step-attested"
        )
      ).toHaveLength(1);
    });

    it("refuses unpublished paths, unknown or archived staff and invalid input", async () => {
      const draft = await f.send("post", "/paths", {
        body: { name: "Draft path", steps: [h.link()] },
      });
      const refused = await h.assign(draft.body.id, [lena]);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe("Learning:PATH_NOT_PUBLISHED");

      const path = await h.publishedPath();
      const former = await f.addStaff("Former Colleague");
      await f.archiveStaff(former);
      const otherWorkspace = await f.addStaff("Other Site", { workspaceId: f.workspaceA2 });
      for (const staffId of [former, otherWorkspace, "no-such-staff"]) {
        const response = await h.assign(path.id, [lena, staffId]);
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("Learning:STAFF_NOT_AVAILABLE");
      }
      // Nothing was stored for the valid person in a refused request.
      expect((await storedAssignments()).filter((entry) => entry.pathId === path.id)).toEqual([]);

      for (const body of [
        { pathId: path.id, staffIds: [] },
        { pathId: path.id, staffIds: [lena, lena] },
        { pathId: path.id, staffIds: [lena], dueDate: "soon" },
        { pathId: path.id, staffIds: [lena], score: 5 },
        {
          pathId: path.id,
          staffIds: Array.from(
            { length: LEARNING_LIMITS.assignStaffMax + 1 },
            (_, index) => `s-${index}`
          ),
        },
      ]) {
        expect((await f.send("post", "/assignments", { body })).status).toBe(400);
      }
      expect((await h.assign(randomUUID(), [lena])).status).toBe(404);

      const limit = vi
        .spyOn(f.repo, "countAssignments")
        .mockResolvedValueOnce(LEARNING_LIMITS.assignmentsPerWorkspace);
      const full = await h.assign(path.id, [lena]);
      limit.mockRestore();
      expect(full.status).toBe(400);
      expect(full.body.code).toBe("Learning:ASSIGNMENT_LIMIT_REACHED");
    });

    it("lets only the assigned person or a training owner attest a step", async () => {
      const path = await h.publishedPath([
        h.link(),
        h.link("Fire safety", "https://example.invalid/fire"),
      ]);
      const record = await h.assigned(path.id, lena);
      const [first, second] = record.steps.map((entry) => entry.step.id);
      const benRecord = await h.assigned(path.id, ben);

      // Manager and a colleague may not attest for Lena; Ben may read but not attest his own.
      expect((await h.attest(record, first, "mia")).status).toBe(403);
      expect((await h.attest(record, first, "ben")).status).toBe(404);
      expect((await h.attest(benRecord, first, "ben")).status).toBe(403);
      expect((await h.attest(record, first, "recordsOnly")).status).toBe(404);
      expect((await h.attest(record, first, "outsider")).status).toBe(404);
      expect((await h.detail(record.id)).progress.done).toBe(0);

      const own = await h.attest(record, first, "lena");
      expect(own.status).toBe(201);
      const afterOwn = own.body as DetailBody;
      expect(afterOwn).toMatchObject({ status: "inProgress", progress: { done: 1, total: 2 } });
      expect(afterOwn.steps[0].done).toMatchObject({
        attestedAt: "2027-01-04T10:00:00.000Z",
        attestedBy: { userId: f.users.lena, name: "lena" },
        procedureVersion: null,
      });

      const stale = await h.attest(record, second, "lena");
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("Learning:STALE_VERSION");
      // Saying it again changes nothing.
      const repeated = await h.attest(afterOwn, first, "lena");
      expect(repeated.status).toBe(201);
      expect(repeated.body.version).toBe(afterOwn.version);
      expect((await h.attest(afterOwn, randomUUID(), "lena")).body.code).toBe(
        "Learning:STEP_NOT_FOUND"
      );

      // A training owner records the last step on Lena's behalf, under their own name.
      const onBehalf = await h.attest(afterOwn, second, "owner");
      expect(onBehalf.status).toBe(201);
      const done = onBehalf.body as DetailBody;
      expect(done).toMatchObject({
        status: "completed",
        completedAt: "2027-01-04T10:00:00.000Z",
        access: { canAttest: false, canConfirm: false, canWithdraw: false },
      });
      expect(done.steps[1].done?.attestedBy.userId).toBe(f.users.owner);
      expect((await auditRows(record.id)).map((row) => row.action)).toEqual([
        "learning.assignment.assigned",
        "learning.assignment.step-attested",
        "learning.assignment.step-attested",
        "learning.assignment.completed",
      ]);
    });

    it("attests the procedure version the person was shown and refuses an older one", async () => {
      const opening = await f.publishedProcedure("Opening checklist");
      const closing = await f.publishedProcedure("Closing checklist");
      const path = await h.publishedPath([h.procedure(opening), h.procedure(closing)]);
      const record = await h.assigned(path.id, lena);
      const [openingStep, closingStep] = record.steps.map((entry) => entry.step.id);

      const first = (await h.attest(record, openingStep, "lena")).body as DetailBody;
      expect(first.steps[0].done?.procedureVersion).toBe(1);

      await f.republishProcedure(opening, "Opening checklist (revised)");
      await f.republishProcedure(closing, "Closing checklist (revised)");
      // Lena still has version 1 on screen, so nothing is recorded as version 2.
      const stale = await h.attest(first, closingStep, "lena");
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("Learning:PROCEDURE_VERSION_CHANGED");
      const missing = await f.send("post", `/assignments/${first.id}/steps/${closingStep}/attest`, {
        actor: "lena",
        body: { version: first.version },
      });
      expect(missing.status).toBe(400);
      const reloaded = await h.detail(first.id, "lena");
      expect(reloaded).toMatchObject({ version: first.version, progress: { done: 1 } });
      const second = (await h.attest(reloaded, closingStep, "lena")).body as DetailBody;
      // The earlier attestation still refers to version 1; the later one to version 2.
      expect(second.steps[0]).toMatchObject({
        step: { procedureVersion: 2 },
        done: { procedureVersion: 1 },
      });
      expect(second.steps[1].done?.procedureVersion).toBe(2);
      const audit = (await auditRows(record.id)).filter(
        (row) => row.action === "learning.assignment.step-attested"
      );
      expect(
        audit.map(
          (row) =>
            (JSON.parse(row.details ?? "{}") as { procedureVersion: number }).procedureVersion
        )
      ).toEqual([1, 2]);
    });

    it("refuses attesting a procedure that is archived or that the person cannot open", async () => {
      const opening = await f.publishedProcedure("Cash handling");
      const path = await h.publishedPath([h.procedure(opening), h.link()]);
      // Mia has no Knowledge access: the link works, the procedure does not.
      const miaRecord = await h.assigned(path.id, mia);
      const [procedureStep, linkStep] = miaRecord.steps.map((entry) => entry.step.id);
      const blocked = await h.attest(miaRecord, procedureStep, "mia");
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe("Learning:STEP_UNAVAILABLE");
      expect((await h.attest(miaRecord, linkStep, "mia")).status).toBe(201);

      const record = await h.assigned(path.id, lena);
      await f.archiveProcedure(opening);
      const archived = await h.attest(record, procedureStep, "lena");
      expect(archived.status).toBe(409);
      expect(archived.body.code).toBe("Learning:STEP_UNAVAILABLE");
      expect((await h.detail(record.id, "lena")).steps[0].step.available).toBe(false);
    });

    it("waits for the named reviewer before a reviewed path counts as completed", async () => {
      const path = await h.publishedPath([h.link()], rita);
      expect(path.reviewer).toMatchObject({ staffId: rita, displayName: "Rita Reviewer" });
      const record = await h.assigned(path.id, lena);
      expect(record.reviewer?.staffId).toBe(rita);

      const early = await h.command("confirm", record, "rita");
      expect(early.status).toBe(409);
      expect(early.body.code).toBe("Learning:STEPS_OUTSTANDING");

      const attested = await h.attestAll(record, "lena");
      expect(attested).toMatchObject({
        status: "awaitingConfirmation",
        completedAt: null,
        access: { canAttest: false, canConfirm: false },
      });
      // Neither the person themself nor their manager may confirm.
      expect((await h.command("confirm", attested, "lena")).status).toBe(403);
      expect((await h.command("confirm", attested, "mia")).status).toBe(403);
      expect((await h.command("confirm", attested, "ben")).status).toBe(404);
      expect((await h.detail(record.id, "rita")).access).toEqual({
        canAttest: false,
        canConfirm: true,
        canWithdraw: false,
      });

      f.setNow("2027-01-05T08:00:00.000Z");
      const confirmed = await h.command("confirm", attested, "rita");
      f.setNow("2027-01-04T10:00:00.000Z");
      expect(confirmed.status).toBe(201);
      expect(confirmed.body).toMatchObject({
        status: "completed",
        completedAt: "2027-01-05T08:00:00.000Z",
        confirmation: {
          confirmedAt: "2027-01-05T08:00:00.000Z",
          confirmedBy: { userId: f.users.rita, name: "rita" },
        },
      });
      expect((await auditRows(record.id)).map((row) => row.action).slice(-2)).toEqual([
        "learning.assignment.confirmed",
        "learning.assignment.completed",
      ]);

      // A training owner may confirm as well; a path without a reviewer needs no confirmation.
      const second = await h.attestAll(await h.assigned(path.id, ben), "owner");
      expect((await h.command("confirm", second, "owner")).body.status).toBe("completed");
      const plain = await h.assigned((await h.publishedPath()).id, lena);
      const needless = await h.command("confirm", plain, "owner");
      expect(needless.status).toBe(409);
      expect(needless.body.code).toBe("Learning:REVIEW_NOT_REQUIRED");
    });

    it("lets nobody confirm their own training, neither a reviewer nor a training owner", async () => {
      // Rita is the reviewer of the path she is assigned.
      const reviewed = await h.publishedPath([h.link()], rita);
      const ritaRecord = await h.attestAll(await h.assigned(reviewed.id, rita), "rita");
      expect(ritaRecord).toMatchObject({
        status: "awaitingConfirmation",
        access: { canConfirm: false },
      });
      expect((await h.command("confirm", ritaRecord, "rita")).status).toBe(403);
      const mine = await f.send("get", "/my-training", { actor: "rita" });
      expect(mine.body.toConfirm.map((item: ItemBody) => item.id)).not.toContain(ritaRecord.id);

      // The second training owner is staff too, and may not confirm for themself either.
      const colleague = await f.addStaff("Colleague Owner", { actor: "colleague" });
      try {
        const other = await h.publishedPath([h.link()], mia);
        const own = await h.attestAll(await h.assigned(other.id, colleague), "colleague");
        expect(own).toMatchObject({
          status: "awaitingConfirmation",
          access: { canConfirm: false, canWithdraw: true },
        });
        expect((await h.command("confirm", own, "colleague")).status).toBe(403);
        expect((await h.detail(own.id)).access.canConfirm).toBe(true);
        expect((await h.command("confirm", own, "owner")).body.status).toBe("completed");
      } finally {
        await f.archiveStaff(colleague);
      }
      expect((await h.command("confirm", ritaRecord, "owner")).body.status).toBe("completed");
    });

    it("stores completion when a path edit removes the last outstanding step", async () => {
      const path = await h.publishedPath([h.link(), h.link("Second", "https://example.invalid/2")]);
      const [first] = path.steps;
      const edit = async (steps: object[]) => {
        const { body } = await f.send("get", `/paths/${path.id}`);
        const response = await f.send("patch", `/paths/${path.id}`, {
          body: {
            version: body.version,
            name: body.name,
            description: body.description,
            ownerUserId: body.ownerUserId,
            steps,
          },
        });
        expect(response.status).toBe(200);
      };
      const done = (await h.attest(await h.assigned(path.id, lena, "2027-02-01"), first.id, "lena"))
        .body as DetailBody;
      const open = await h.assigned(path.id, ben);
      await edit([h.link()].map((step) => ({ ...step, id: first.id })));
      const settled = await h.detail(done.id);
      expect(settled).toMatchObject({
        status: "completed",
        completedAt: "2027-01-04T10:00:00.000Z",
        version: done.version + 1,
        followUp: { status: "none" },
      });
      expect((await auditRows(done.id)).at(-1)).toMatchObject({
        action: "learning.assignment.completed",
        actorUserId: f.users.owner,
      });
      expect(await h.detail(open.id)).toMatchObject({
        status: "notStarted",
        version: open.version,
        completedAt: null,
      });
      // A step added later does not reopen it.
      await edit([{ ...h.link(), id: first.id }, h.link("Third", "https://example.invalid/3")]);
      expect((await h.detail(done.id)).status).toBe("completed");
    });

    it("assigns the largest allowed group at once, also when it is already due", async () => {
      const staff: string[] = [];
      for (let index = 0; index < LEARNING_LIMITS.assignStaffMax; index += 1) {
        staff.push(await f.addStaff(`Crew ${index}`));
      }
      try {
        const path = await h.publishedPath();
        const response = await h.assign(path.id, staff, { dueDate: "2027-01-04" });
        expect(response.status).toBe(201);
        expect(response.body).toMatchObject({ created: staff.length, existing: 0 });
        expect(
          (await storedAssignments()).filter(
            (entry) => entry.pathId === path.id && entry.followUp.status === "scheduled"
          )
        ).toHaveLength(staff.length);
      } finally {
        for (const staffId of staff) {
          await f.archiveStaff(staffId);
        }
      }
    });

    it("names only current staff as reviewer and keeps the reviewer chosen at assignment", async () => {
      const path = await h.publishedPath([h.link()], rita);
      const record = await h.assigned(path.id, lena);

      const former = await f.addStaff("Former Reviewer");
      await f.archiveStaff(former);
      for (const reviewerStaffId of [former, "no-such-staff"]) {
        const response = await f.send("post", `/paths/${path.id}/reviewer`, {
          body: { version: path.version, reviewerStaffId },
        });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("Learning:REVIEWER_NOT_AVAILABLE");
      }
      const byReader = await f.send("post", `/paths/${path.id}/reviewer`, {
        actor: "reader",
        body: { version: path.version, reviewerStaffId: mia },
      });
      expect(byReader.status).toBe(403);

      const cleared = await f.send("post", `/paths/${path.id}/reviewer`, {
        body: { version: path.version, reviewerStaffId: null },
      });
      expect(cleared.status).toBe(201);
      expect(cleared.body).toMatchObject({ reviewer: null, version: path.version + 1 });
      // Lena's assignment still waits for Rita; Ben's new one needs no confirmation.
      expect((await h.attestAll(record, "lena")).status).toBe("awaitingConfirmation");
      expect((await h.attestAll(await h.assigned(path.id, ben), "owner")).status).toBe("completed");

      // A reviewer who may not read training paths cannot see or confirm the record.
      const unreadable = await f.addStaff("No Path Access", { actor: "noPathReviewer" });
      const other = await h.publishedPath([h.link()], unreadable);
      const waiting = await h.attestAll(await h.assigned(other.id, lena), "lena");
      expect(
        (await f.send("get", `/assignments/${waiting.id}`, { actor: "noPathReviewer" })).status
      ).toBe(404);
      expect((await h.command("confirm", waiting, "noPathReviewer")).status).toBe(404);
      const options = await f.send("get", "/staff-options");
      expect(options.status).toBe(200);
      const names = options.body.items.map((item: { displayName: string }) => item.displayName);
      expect(names).toContain("Rita Reviewer");
      expect(names).not.toContain("Former Reviewer");
      expect((await f.send("get", "/staff-options", { actor: "reader" })).status).toBe(403);
    });

    it("withdraws open training and reopens the same record when assigned again", async () => {
      const path = await h.publishedPath([h.link(), h.link("Second", "https://example.invalid/2")]);
      const record = await h.assigned(path.id, lena);
      const started = (await h.attest(record, record.steps[0].step.id, "lena")).body as DetailBody;

      expect((await h.command("withdraw", started, "mia")).status).toBe(403);
      expect((await h.command("withdraw", started, "lena")).status).toBe(403);
      const withdrawn = await h.command("withdraw", started);
      expect(withdrawn.status).toBe(201);
      expect(withdrawn.body).toMatchObject({
        status: "withdrawn",
        withdrawnAt: "2027-01-04T10:00:00.000Z",
        access: { canAttest: false, canConfirm: false, canWithdraw: false },
      });
      const again = await h.command("withdraw", withdrawn.body);
      expect(again.body.code).toBe("Learning:ASSIGNMENT_WITHDRAWN");
      const late = await h.attest(withdrawn.body, record.steps[1].step.id, "lena");
      expect(late.body.code).toBe("Learning:ASSIGNMENT_WITHDRAWN");
      const mine = await f.send("get", "/my-training", { actor: "lena" });
      expect(mine.body.items.map((item: ItemBody) => item.id)).not.toContain(record.id);

      const reopened = await h.assign(path.id, [lena], { dueDate: "2027-03-01" });
      expect(reopened.body).toMatchObject({ created: 1, existing: 0 });
      expect((reopened.body as AssignBody).items[0]).toMatchObject({
        id: record.id,
        status: "inProgress",
        dueDate: "2027-03-01",
        progress: { done: 1, total: 2 },
      });

      const done = await h.attestAll(await h.assigned((await h.publishedPath()).id, lena), "lena");
      const kept = await h.command("withdraw", done);
      expect(kept.status).toBe(409);
      expect(kept.body.code).toBe("Learning:ASSIGNMENT_COMPLETED");
    });

    it("rolls back the assignment when the audit write fails", async () => {
      const path = await h.publishedPath();
      const key = randomUUID();
      f.failNextAuditWrite();
      const failed = await h.assign(path.id, [lena], { key, dueDate: "2027-02-01" });
      expect(failed.status).toBe(500);
      expect((await storedAssignments()).filter((entry) => entry.pathId === path.id)).toEqual([]);
      // The same key works afterwards: nothing of the failed attempt was kept.
      const retried = await h.assign(path.id, [lena], { key, dueDate: "2027-02-01" });
      expect(retried.body).toMatchObject({ created: 1, existing: 0 });
      expect(
        await prisma.outboxEvent.count({
          where: { tenantId: f.tenantA, eventType: "learning.assignment.due" },
        })
      ).toBeGreaterThan(0);
    });
  }
);
