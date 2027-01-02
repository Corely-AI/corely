import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import type { EmployeeTask, MeetingActionList, TeamMeetingDetail } from "@corely/contracts";
import {
  teamMeetingsFixture,
  teamMeetingsTestDatabase,
  type MeetingsActor,
  type MeetingsSendOptions,
  type TeamMeetingsFixture,
} from "./team-meetings-fixture";

const url = teamMeetingsTestDatabase();

describe.skipIf(!url)(
  "Meeting decisions and follow-up tasks against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    let prisma: PrismaService;
    let f: TeamMeetingsFixture;

    /** An open meeting of organizer and attendee with one agenda item. */
    const meetingWithItem = async (participants: MeetingsActor[] = ["attendee"]) => {
      const created = await f.send("post", "", {
        body: {
          title: "Weekly operations",
          startsAt: "2027-01-05T09:00:00+01:00",
          durationMinutes: 30,
          organizerStaffId: f.staffIds.organizer,
          participantStaffIds: participants.map(
            (actor) => f.staffIds[actor as keyof typeof f.staffIds]
          ),
        },
      });
      expect(created.status).toBe(201);
      const withItem = await f.send("post", `/${created.body.id}/agenda`, {
        body: { title: "Rota gaps" },
      });
      expect(withItem.status).toBe(201);
      const meeting = withItem.body as TeamMeetingDetail;
      return { meeting, id: meeting.id, itemId: meeting.agenda[0].id };
    };
    const decide = async (
      meetingId: string,
      agendaItemId: string,
      text = "Hire one temp for Friday",
      options: MeetingsSendOptions = {}
    ) => {
      const response = await f.send("post", `/${meetingId}/decisions`, {
        body: { agendaItemId, text },
        ...options,
      });
      expect(response.status).toBe(201);
      return response.body as TeamMeetingDetail;
    };
    const close = async (meetingId: string, expectedVersion: number) => {
      const response = await f.send("post", `/${meetingId}/close`, { body: { expectedVersion } });
      expect(response.status).toBe(201);
      return response.body as TeamMeetingDetail;
    };
    const action = (agendaItemId: string, overrides: object = {}) => ({
      title: "Book the temp",
      ownerStaffId: f.staffIds.attendee,
      dueAt: "2027-01-08T17:00:00+01:00",
      agendaItemId,
      ...overrides,
    });
    const stored = (id: string) =>
      f.repo.getMeeting({ tenantId: f.tenantA, workspaceId: f.workspaceA }, id);
    const tasksOf = async (actor: MeetingsActor) =>
      (await f.tasks.list({}, f.ctxOf(actor))).items as EmployeeTask[];
    const sourcesOf = async (taskId: string, actor: MeetingsActor = "organizer") =>
      (await f.taskContext.get(taskId, f.ctxOf(actor))).sources;

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await teamMeetingsFixture(prisma);
    });
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    it("lists a record written before decisions existed", async () => {
      const { id } = await meetingWithItem();
      const where = { tenantId: f.tenantA, moduleId: "team-meetings", key: id };
      const row = await f.prisma.extKv.findFirstOrThrow({ where });
      const older = { ...(row.value as Record<string, string>) };
      for (const field of ["status", "closedAt", "decisions", "actions", "minutes"]) {
        delete older[field];
      }
      await f.prisma.extKv.update({ where: { id: row.id }, data: { value: older } });
      const listed = await f.send("get", "?when=all");
      expect(listed.status).toBe(200);
      expect(listed.body.items.find((item: { id: string }) => item.id === id)).toMatchObject({
        status: "OPEN",
        agendaItemCount: 1,
        decisionCount: 0,
        actionCount: 0,
      });
    });

    it("records a decision with who, what and when, and lets it be edited while open", async () => {
      const { id, itemId } = await meetingWithItem();
      const recorded = await decide(id, itemId, "Hire one temp for Friday", { actor: "attendee" });
      expect(recorded.decisions).toHaveLength(1);
      const [decision] = recorded.decisions;
      expect(decision).toMatchObject({
        agendaItemId: itemId,
        text: "Hire one temp for Friday",
        recordedAt: "2027-01-04T09:00:00.000Z",
        correctsDecisionId: null,
        canEdit: true,
        recordedBy: { staffId: f.staffIds.attendee, displayName: "Staff attendee" },
      });
      expect(decision).not.toHaveProperty("recordedByUserId");

      const edited = await f.send("patch", `/${id}/decisions/${decision.id}`, {
        actor: "attendee",
        body: { text: "Hire two temps", expectedVersion: recorded.version },
      });
      expect(edited.status).toBe(200);
      expect(edited.body.decisions[0].text).toBe("Hire two temps");

      const stale = await f.send("patch", `/${id}/decisions/${decision.id}`, {
        body: { text: "Overwrite", expectedVersion: recorded.version },
      });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("TeamMeetings:STALE_VERSION");

      // Someone who does not attend cannot record, and does not learn the meeting exists.
      const hidden = await f.send("post", `/${id}/decisions`, {
        actor: "colleague",
        body: { agendaItemId: itemId, text: "Not mine to decide" },
      });
      expect(hidden.status).toBe(404);
      const unknownItem = await f.send("post", `/${id}/decisions`, {
        body: { agendaItemId: randomUUID(), text: "No such topic" },
      });
      expect(unknownItem.status).toBe(404);

      const audit = await prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, entityId: id, action: { contains: "decision" } },
      });
      expect(audit.map((entry) => entry.action).sort()).toEqual([
        "team-meetings.decision.recorded",
        "team-meetings.decision.updated",
      ]);
    });

    it("keeps a closed meeting unchanged and shows a correction next to the original", async () => {
      const { id, itemId } = await meetingWithItem();
      const open = await decide(id, itemId);
      const original = open.decisions[0];

      const early = await f.send("post", `/${id}/decisions/${original.id}/corrections`, {
        body: { text: "Too early" },
      });
      expect(early.status).toBe(409);
      expect(early.body.code).toBe("TeamMeetings:MEETING_NOT_CLOSED");
      const notOrganizer = await f.send("post", `/${id}/close`, {
        actor: "attendee",
        body: { expectedVersion: open.version },
      });
      expect(notOrganizer.status).toBe(403);

      const closed = await close(id, open.version);
      expect(closed).toMatchObject({ status: "CLOSED", closedAt: "2027-01-04T09:00:00.000Z" });
      expect(closed.access).toMatchObject({
        canEdit: false,
        canPropose: false,
        canRecordDecisions: false,
        canCorrectDecisions: true,
        canClose: false,
      });
      expect(closed.decisions[0].canEdit).toBe(false);
      const before = await stored(id);

      const version = { expectedVersion: closed.version };
      const refused = await Promise.all([
        f.send("patch", `/${id}`, {
          actor: "manager",
          body: {
            title: "Rewritten",
            startsAt: closed.startsAt,
            durationMinutes: 30,
            organizerStaffId: f.staffIds.organizer,
            participantStaffIds: [f.staffIds.attendee],
            ...version,
          },
        }),
        f.send("post", `/${id}/agenda`, { body: { title: "Late topic" } }),
        f.send("patch", `/${id}/agenda/${itemId}`, {
          body: {
            title: "Renamed",
            ownerStaffId: null,
            notes: null,
            link: null,
            done: true,
            ...version,
          },
        }),
        f.send("delete", `/${id}/agenda/${itemId}`, { body: version }),
        f.send("put", `/${id}/agenda/order`, { body: { itemIds: [itemId], ...version } }),
        f.send("patch", `/${id}/decisions/${original.id}`, {
          body: { text: "Rewritten", ...version },
        }),
        f.send("post", `/${id}/decisions`, { body: { agendaItemId: itemId, text: "One more" } }),
        f.send("post", `/${id}/close`, { body: version }),
      ]);
      expect(refused.map((response) => [response.status, response.body.code])).toEqual(
        refused.map(() => [409, "TeamMeetings:MEETING_CLOSED"])
      );
      expect(await stored(id)).toEqual(before);

      const corrected = await f.send("post", `/${id}/decisions/${original.id}/corrections`, {
        actor: "attendee",
        body: { text: "Two temps, not one" },
      });
      expect(corrected.status).toBe(201);
      expect(corrected.body.decisions).toHaveLength(2);
      expect(corrected.body.decisions[0]).toMatchObject({
        id: original.id,
        text: "Hire one temp for Friday",
        correctsDecisionId: null,
      });
      expect(corrected.body.decisions[1]).toMatchObject({
        text: "Two temps, not one",
        correctsDecisionId: original.id,
        recordedBy: { staffId: f.staffIds.attendee },
      });
      // The original entry is stored exactly as it was when the meeting closed.
      expect((await stored(id))?.decisions[0]).toEqual(before?.decisions[0]);

      const list = await f.send("get", "?when=all");
      expect(list.body.items.find((item: { id: string }) => item.id === id)).toMatchObject({
        status: "CLOSED",
        decisionCount: 2,
      });
    });

    it("creates the follow-up task in Tasks, assigned and linked back to the meeting", async () => {
      const { id, itemId } = await meetingWithItem();
      const created = await f.send("post", `/${id}/actions`, { body: action(itemId) });
      expect(created.status).toBe(201);
      const list = created.body as MeetingActionList;
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        agendaItemId: itemId,
        decisionId: null,
        createdBy: { staffId: f.staffIds.organizer },
        task: {
          availability: "available",
          title: "Book the temp",
          status: "OPEN",
          dueAt: "2027-01-08T16:00:00.000Z",
          owner: { staffId: f.staffIds.attendee, displayName: "Staff attendee", archived: false },
        },
      });
      expect(list.access).toEqual({ canCreate: true, canLink: true });
      const taskId =
        list.items[0].task.availability === "available" ? list.items[0].task.taskId : "";

      // The assignee finds it in their own task list, with the meeting as its source.
      const mine = await tasksOf("attendee");
      expect(mine.filter((task) => task.id === taskId)).toHaveLength(1);
      expect(await sourcesOf(taskId, "attendee")).toEqual([
        { kind: "meeting", id, status: "available" },
      ]);

      // The meeting stores the link and nothing else about the task.
      const record = await stored(id);
      expect(record?.actions).toHaveLength(1);
      expect(Object.keys(record?.actions[0] ?? {}).sort()).toEqual([
        "agendaItemId",
        "createdAt",
        "createdByStaffId",
        "createdByUserId",
        "decisionId",
        "id",
        "taskId",
      ]);
      expect(JSON.stringify(record)).not.toContain("Book the temp");

      const detail = await f.send("get", `/${id}`);
      expect(detail.body.actionCount).toBe(1);
      const blocked = await f.send("delete", `/${id}/agenda/${itemId}`, {
        body: { expectedVersion: detail.body.version },
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe("TeamMeetings:AGENDA_ITEM_HAS_RECORDS");
    });

    it("creates one task when the same request is sent twice", async () => {
      const { id, itemId } = await meetingWithItem();
      const key = randomUUID();
      const first = await f.send("post", `/${id}/actions`, { body: action(itemId), key });
      const again = await f.send("post", `/${id}/actions`, { body: action(itemId), key });
      expect([first.status, again.status]).toEqual([201, 201]);
      expect(again.body.items).toEqual(first.body.items);
      expect((await stored(id))?.actions).toHaveLength(1);
      const linked = [];
      for (const task of await tasksOf("manager")) {
        if (
          (await sourcesOf(task.id, "manager")).some((source) => "id" in source && source.id === id)
        ) {
          linked.push(task.id);
        }
      }
      expect(linked).toHaveLength(1);

      const reused = await f.send("post", `/${id}/actions`, {
        body: action(itemId, { title: "Something else" }),
        key,
      });
      expect(reused.status).toBe(409);
    });

    it("creates an action from a decision, also after the meeting is closed", async () => {
      const { id, itemId } = await meetingWithItem();
      const decided = await decide(id, itemId);
      const closed = await close(id, decided.version);
      const created = await f.send("post", `/${id}/actions`, {
        body: action(null as unknown as string, {
          agendaItemId: null,
          decisionId: closed.decisions[0].id,
        }),
      });
      expect(created.status).toBe(201);
      expect(created.body.items[0]).toMatchObject({
        agendaItemId: null,
        decisionId: closed.decisions[0].id,
      });

      // The due date is optional, as it is in Tasks.
      const undated = await f.send("post", `/${id}/actions`, {
        body: { title: "Tell the team", ownerStaffId: f.staffIds.attendee, agendaItemId: itemId },
      });
      expect(undated.status).toBe(201);
      expect(undated.body.items[1].task).toMatchObject({ title: "Tell the team", dueAt: null });

      const both = await f.send("post", `/${id}/actions`, {
        body: action(itemId, { decisionId: closed.decisions[0].id }),
      });
      expect(both.status).toBe(400);
      const unknownOrigin = await f.send("post", `/${id}/actions`, {
        body: action(randomUUID()),
      });
      expect(unknownOrigin.status).toBe(400);
      expect(unknownOrigin.body.code).toBe("TeamMeetings:ACTION_ORIGIN_NOT_FOUND");
    });

    it("rejects an assignee outside the workspace and creates nothing", async () => {
      const { id, itemId } = await meetingWithItem();
      const elsewhere = await f.addStaff("Other workspace", { workspaceId: f.workspaceA2 });
      const otherTenant = await f.addStaff("Other tenant", {
        tenantId: f.tenantB,
        workspaceId: f.workspaceB,
      });
      const archived = await f.addStaff("Left the team");
      await f.archiveStaff(archived);
      const before = (await tasksOf("manager")).length;
      for (const ownerStaffId of [elsewhere, otherTenant, archived, randomUUID()]) {
        const response = await f.send("post", `/${id}/actions`, {
          body: action(itemId, { ownerStaffId }),
        });
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(response.status).toBeLessThan(500);
      }
      expect((await tasksOf("manager")).length).toBe(before);
      expect((await stored(id))?.actions).toEqual([]);
    });

    it("leaves creating and linking to what Tasks allows the person", async () => {
      const { id, itemId } = await meetingWithItem();
      // The attendee reads and completes only their own tasks; they cannot create one.
      const cannotCreate = await f.send("post", `/${id}/actions`, {
        actor: "attendee",
        body: action(itemId),
      });
      expect(cannotCreate.status).toBe(403);
      expect(cannotCreate.body.code).toBe("TeamMeetings:TASKS_UNAVAILABLE");

      const theirs = (await f.tasks.command(
        "create",
        null,
        { title: "Colleague's task", ownerStaffId: f.staffIds.colleague, dueAt: null },
        randomUUID(),
        f.ctxOf("organizer")
      )) as EmployeeTask;
      const own = (await f.tasks.command(
        "create",
        null,
        { title: "Attendee's task", ownerStaffId: f.staffIds.attendee, dueAt: null },
        randomUUID(),
        f.ctxOf("organizer")
      )) as EmployeeTask;

      // A task the person may not read cannot be attached, and is not told apart from a missing one.
      for (const taskId of [theirs.id, randomUUID()]) {
        const response = await f.send("post", `/${id}/actions/link`, {
          actor: "attendee",
          body: { taskId, agendaItemId: itemId },
        });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("TeamMeetings:TASK_UNAVAILABLE");
      }
      expect((await stored(id))?.actions).toEqual([]);
      expect(await sourcesOf(theirs.id)).toEqual([]);

      const linked = await f.send("post", `/${id}/actions/link`, {
        actor: "attendee",
        body: { taskId: own.id, agendaItemId: itemId },
      });
      expect(linked.status).toBe(201);
      expect(linked.body.items[0].task).toMatchObject({ taskId: own.id, title: "Attendee's task" });
      expect(linked.body.access).toEqual({ canCreate: false, canLink: true });
      expect(await sourcesOf(own.id)).toEqual([{ kind: "meeting", id, status: "available" }]);

      const twice = await f.send("post", `/${id}/actions/link`, {
        body: { taskId: own.id, agendaItemId: itemId },
      });
      expect(twice.status).toBe(409);
      expect(twice.body.code).toBe("TeamMeetings:ACTION_ALREADY_LINKED");
    });

    it("offers and allows linking only to people who may change tasks", async () => {
      const { id, itemId } = await meetingWithItem(["taskReader"]);
      const own = (await f.tasks.command(
        "create",
        null,
        { title: "Read only", ownerStaffId: f.staffIds.taskReader, dueAt: null },
        randomUUID(),
        f.ctxOf("organizer")
      )) as EmployeeTask;
      const list = await f.send("get", `/${id}/actions`, { actor: "taskReader" });
      expect(list.body.access).toEqual({ canCreate: false, canLink: false });
      // They can read the task, but a refusal by Tasks is not a loss of access to the meeting.
      const refused = await f.send("post", `/${id}/actions/link`, {
        actor: "taskReader",
        body: { taskId: own.id, agendaItemId: itemId },
      });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe("TeamMeetings:TASK_LINK_REFUSED");
      expect((await stored(id))?.actions).toEqual([]);
      expect(await sourcesOf(own.id)).toEqual([]);
    });

    it("reads the task status from Tasks each time and keeps no copy", async () => {
      const { id, itemId } = await meetingWithItem();
      const created = await f.send("post", `/${id}/actions`, { body: action(itemId) });
      const before = await stored(id);
      const [task] = (await tasksOf("attendee")).filter(
        (entry) => entry.id === created.body.items[0].task.taskId
      );
      await f.tasks.command(
        "complete",
        task.id,
        { version: task.version },
        randomUUID(),
        f.ctxOf("attendee")
      );
      const after = await f.send("get", `/${id}/actions`);
      expect(after.status).toBe(200);
      expect(after.body.items[0].task.status).toBe("COMPLETED");
      // Nothing about the meeting was written when the task changed.
      expect(await stored(id)).toEqual(before);

      // Renaming in Tasks shows here as well, again without a write to the meeting.
      const current = (await tasksOf("organizer")).find((entry) => entry.id === task.id);
      await f.tasks.command(
        "update",
        task.id,
        {
          title: "Book two temps",
          ownerStaffId: f.staffIds.organizer,
          dueAt: null,
          version: current?.version,
        },
        randomUUID(),
        f.ctxOf("organizer")
      );
      const renamed = await f.send("get", `/${id}/actions`, { actor: "attendee" });
      expect(renamed.body.items[0].task).toMatchObject({
        title: "Book two temps",
        owner: { staffId: f.staffIds.organizer },
        dueAt: null,
      });
    });

    it("tells a participant without Tasks access only that a task exists", async () => {
      const { id, itemId } = await meetingWithItem(["attendee", "colleague"]);
      await f.send("post", `/${id}/actions`, { body: action(itemId) });
      const seen = await f.send("get", `/${id}/actions`, { actor: "colleague" });
      expect(seen.status).toBe(200);
      expect(seen.body.items).toHaveLength(1);
      expect(seen.body.items[0].task).toEqual({ availability: "unavailable" });
      expect(JSON.stringify(seen.body)).not.toContain("Book the temp");
      expect(seen.body.access).toEqual({ canCreate: false, canLink: false });

      const refused = await f.send("post", `/${id}/actions`, {
        actor: "colleague",
        body: action(itemId),
      });
      expect(refused.status).toBe(403);
      const linkRefused = await f.send("post", `/${id}/actions/link`, {
        actor: "colleague",
        body: { taskId: randomUUID(), agendaItemId: itemId },
      });
      expect(linkRefused.status).toBe(400);
      expect(linkRefused.body.code).toBe("TeamMeetings:TASK_UNAVAILABLE");
    });

    it("keeps meeting notes usable while the Tasks app is off", async () => {
      const { id, itemId } = await meetingWithItem();
      await f.send("post", `/${id}/actions`, { body: action(itemId) });
      await f.setAppEnabled("tasks", f.tenantA, false);
      try {
        const detail = await f.send("get", `/${id}`);
        expect(detail.status).toBe(200);
        expect(detail.body.actionCount).toBe(1);
        const decided = await f.send("post", `/${id}/decisions`, {
          body: { agendaItemId: itemId, text: "Decided without Tasks" },
        });
        expect(decided.status).toBe(201);
        const actions = await f.send("get", `/${id}/actions`);
        expect(actions.body.items[0].task).toEqual({ availability: "unavailable" });
        expect(actions.body.access).toEqual({ canCreate: false, canLink: false });
        const create = await f.send("post", `/${id}/actions`, { body: action(itemId) });
        expect(create.status).toBe(403);
        expect(create.body.code).toBe("TeamMeetings:TASKS_UNAVAILABLE");
      } finally {
        await f.setAppEnabled("tasks", f.tenantA, true);
      }
    });

    it("deletes a meeting, leaving its tasks in Tasks without the link", async () => {
      const { id, itemId } = await meetingWithItem();
      const created = await f.send("post", `/${id}/actions`, { body: action(itemId) });
      const taskId = created.body.items[0].task.taskId as string;
      const task = (await tasksOf("attendee")).find((entry) => entry.id === taskId);
      const version = (await stored(id))?.version as number;

      const notAllowed = await f.send("delete", `/${id}`, {
        actor: "attendee",
        body: { expectedVersion: version },
      });
      expect(notAllowed.status).toBe(403);
      const stale = await f.send("delete", `/${id}`, { body: { expectedVersion: version - 1 } });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("TeamMeetings:STALE_VERSION");

      const key = randomUUID();
      const deleted = await f.send("delete", `/${id}`, { body: { expectedVersion: version }, key });
      expect(deleted.status).toBe(200);
      expect(deleted.body).toEqual({ id, deleted: true });
      const retried = await f.send("delete", `/${id}`, { body: { expectedVersion: version }, key });
      expect(retried.body).toEqual({ id, deleted: true });

      expect(await stored(id)).toBeNull();
      expect((await f.send("get", `/${id}`)).status).toBe(404);
      expect((await f.send("get", `/${id}/actions`)).status).toBe(404);

      // The task is exactly as it was; only its link to the meeting is gone.
      const kept = (await tasksOf("attendee")).find((entry) => entry.id === taskId);
      expect(kept).toEqual(task);
      expect(await sourcesOf(taskId, "attendee")).toEqual([]);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, action: "team-meetings.meeting.deleted", entityId: id },
      });
      expect(audit).toHaveLength(1);
      expect(JSON.parse(audit[0].details ?? "{}")).toMatchObject({ detachedTasks: 1 });
    });

    it("applies workspace isolation and the meeting permission to the new endpoints", async () => {
      const { id, itemId } = await meetingWithItem();
      const decided = await decide(id, itemId);
      const decisionId = decided.decisions[0].id;
      const calls = (options: MeetingsSendOptions) => [
        f.send("post", `/${id}/decisions`, {
          ...options,
          body: { agendaItemId: itemId, text: "x" },
        }),
        f.send("patch", `/${id}/decisions/${decisionId}`, {
          ...options,
          body: { text: "x", expectedVersion: decided.version },
        }),
        f.send("post", `/${id}/decisions/${decisionId}/corrections`, {
          ...options,
          body: { text: "x" },
        }),
        f.send("post", `/${id}/close`, { ...options, body: { expectedVersion: decided.version } }),
        f.send("get", `/${id}/actions`, options),
        f.send("post", `/${id}/actions`, { ...options, body: action(itemId) }),
        f.send("post", `/${id}/actions/link`, {
          ...options,
          body: { taskId: randomUUID(), agendaItemId: itemId },
        }),
        f.send("delete", `/${id}`, { ...options, body: { expectedVersion: decided.version } }),
      ];
      // Another tenant, another workspace of the same tenant, and a non-participant: all 404.
      for (const options of [
        { actor: "outsider" },
        { actor: "manager", workspaceId: f.workspaceA2 },
        { actor: "colleague" },
      ] satisfies MeetingsSendOptions[]) {
        const responses = await Promise.all(calls(options));
        expect(responses.map((response) => response.status)).toEqual(responses.map(() => 404));
      }
      // Without the meeting permission every endpoint refuses, whatever else the role holds.
      for (const actor of ["bystander", "manageOnly"] as const) {
        const responses = await Promise.all(calls({ actor }));
        expect(responses.map((response) => response.status)).toEqual(responses.map(() => 403));
      }
      expect(await stored(id)).toMatchObject({ status: "OPEN", version: decided.version });
      expect((await stored(id))?.actions).toEqual([]);
    });

    it("rolls back the task when recording the link fails", async () => {
      const { id, itemId } = await meetingWithItem();
      const before = (await tasksOf("manager")).length;
      // The first audit write of the command belongs to Tasks; failing it aborts the whole command.
      f.failNextAuditWrite();
      const failed = await f.send("post", `/${id}/actions`, { body: action(itemId) });
      expect(failed.status).toBe(500);
      expect((await tasksOf("manager")).length).toBe(before);
      expect((await stored(id))?.actions).toEqual([]);
    });
  }
);
