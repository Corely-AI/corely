import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import type {
  EmployeeTask,
  MeetingDecisionSearch,
  MeetingPreviousActions,
  TeamMeetingDetail,
} from "@corely/contracts";
import {
  teamMeetingsFixture,
  teamMeetingsTestDatabase,
  type MeetingsActor,
  type MeetingsSendOptions,
  type TeamMeetingsFixture,
} from "./team-meetings-fixture";

const url = teamMeetingsTestDatabase();

describe.skipIf(!url)("Meeting history against disposable PostgreSQL", { timeout: 60000 }, () => {
  let prisma: PrismaService;
  let f: TeamMeetingsFixture;
  type Staffed = keyof TeamMeetingsFixture["staffIds"];

  const meeting = async (
    options: {
      title?: string;
      startsAt?: string;
      organizer?: Staffed;
      participants?: Staffed[];
      actor?: MeetingsActor;
    } = {}
  ) => {
    const created = await f.send("post", "", {
      actor: options.actor ?? "organizer",
      body: {
        title: options.title ?? "Weekly operations",
        startsAt: options.startsAt ?? "2027-01-05T09:00:00Z",
        durationMinutes: 30,
        organizerStaffId: f.staffIds[options.organizer ?? "organizer"],
        participantStaffIds: (options.participants ?? ["attendee"]).map(
          (actor) => f.staffIds[actor]
        ),
      },
    });
    expect(created.status).toBe(201);
    const withItem = await f.send("post", `/${created.body.id}/agenda`, {
      actor: options.actor ?? "organizer",
      body: { title: "Rota gaps" },
    });
    expect(withItem.status).toBe(201);
    const detail = withItem.body as TeamMeetingDetail;
    return { id: detail.id, itemId: detail.agenda[0].id, version: detail.version };
  };
  const decide = async (
    meetingId: string,
    agendaItemId: string,
    text: string,
    options: MeetingsSendOptions = {}
  ) => {
    const response = await f.send("post", `/${meetingId}/decisions`, {
      body: { agendaItemId, text },
      ...options,
    });
    expect(response.status).toBe(201);
    return response.body as TeamMeetingDetail;
  };
  const search = async (query: Record<string, string>, options: MeetingsSendOptions = {}) => {
    const response = await f.send(
      "get",
      `/decisions?${new URLSearchParams(query).toString()}`,
      options
    );
    expect(response.status).toBe(200);
    return response.body as MeetingDecisionSearch;
  };
  const texts = (result: MeetingDecisionSearch) => result.items.map((item) => item.text);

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

  it("finds decisions only in meetings the person may open", async () => {
    const token = `tok${randomUUID().slice(0, 8)}`;
    const shared = await meeting();
    await decide(shared.id, shared.itemId, `Hire one temp ${token}`);
    // A meeting the organizer and attendee do not attend.
    const closedDoor = await meeting({
      actor: "manager",
      organizer: "colleague",
      participants: [],
      title: "Pay review",
    });
    await decide(closedDoor.id, closedDoor.itemId, `Raise the night rate ${token}`, {
      actor: "manager",
    });

    for (const actor of ["organizer", "attendee"] as const) {
      const result = await search({ q: token }, { actor });
      expect(texts(result)).toEqual([`Hire one temp ${token}`]);
      expect(result.total).toBe(1);
      expect(JSON.stringify(result)).not.toContain("night rate");
    }
    expect(texts(await search({ q: token }, { actor: "colleague" }))).toEqual([
      `Raise the night rate ${token}`,
    ]);
    const everything = await search({ q: token }, { actor: "manager" });
    expect(everything.total).toBe(2);
    expect(everything.items.find((item) => item.text.startsWith("Hire"))).toMatchObject({
      meetingId: shared.id,
      meetingTitle: "Weekly operations",
      meetingStatus: "OPEN",
      agendaItemId: shared.itemId,
      agendaItemTitle: "Rota gaps",
      recordedBy: { staffId: f.staffIds.organizer, displayName: "Staff organizer" },
      correctsDecisionId: null,
      correctedByDecisionId: null,
    });

    // Naming someone else's meeting in the filter does not open it.
    const narrowed = await search(
      { q: token, participantStaffId: f.staffIds.colleague },
      { actor: "attendee" }
    );
    expect(narrowed).toMatchObject({ items: [], total: 0 });
    // The title of a meeting one may not open is not searchable either.
    expect((await search({ q: "Pay review" }, { actor: "attendee" })).total).toBe(0);

    // Another tenant, another workspace, and an account without a staff profile find nothing.
    expect((await search({ q: token }, { actor: "outsider" })).total).toBe(0);
    expect(
      (await search({ q: token }, { actor: "manager", workspaceId: f.workspaceA2 })).total
    ).toBe(0);
    expect((await search({ q: token }, { actor: "noProfile" })).total).toBe(0);
    for (const actor of ["bystander", "manageOnly"] as const) {
      expect((await f.send("get", `/decisions?q=${token}`, { actor })).status).toBe(403);
    }
  });

  it("filters by text, meeting date and participant, and pages the result", async () => {
    const token = `tok${randomUUID().slice(0, 8)}`;
    const january = await meeting({ startsAt: "2027-01-12T09:00:00+01:00" });
    await decide(january.id, january.itemId, `Hire one temp ${token}`);
    await decide(january.id, january.itemId, `Move stocktake to Monday ${token}`);
    const march = await meeting({
      startsAt: "2027-03-09T09:00:00+01:00",
      participants: ["attendee", "colleague"],
      title: "Supplier review",
    });
    await decide(march.id, march.itemId, `Order uniforms ${token}`);

    expect(texts(await search({ q: token }))).toEqual([
      `Order uniforms ${token}`,
      `Move stocktake to Monday ${token}`,
      `Hire one temp ${token}`,
    ]);
    expect(texts(await search({ q: `${token} TEMP` }))).toEqual([`Hire one temp ${token}`]);
    expect(texts(await search({ q: `${token} supplier` }))).toEqual([`Order uniforms ${token}`]);
    expect(texts(await search({ q: token, from: "2027-02-01T00:00:00+01:00" }))).toEqual([
      `Order uniforms ${token}`,
    ]);
    expect(
      (await search({ q: token, from: "2027-01-01T00:00:00Z", to: "2027-02-01T00:00:00Z" })).total
    ).toBe(2);
    expect(texts(await search({ q: token, participantStaffId: f.staffIds.colleague }))).toEqual([
      `Order uniforms ${token}`,
    ]);

    const secondPage = await search({ q: token, page: "2", pageSize: "2" });
    expect(secondPage).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(texts(secondPage)).toEqual([`Hire one temp ${token}`]);

    for (const bad of [
      "from=2027-02-01T00:00:00Z&to=2027-01-01T00:00:00Z",
      "from=yesterday",
      "participantStaffId=someone",
      "pageSize=1000",
      "workspaceId=other",
    ]) {
      expect((await f.send("get", `/decisions?${bad}`)).status).toBe(400);
    }
  });

  it("shows a correction and the entry it corrects side by side", async () => {
    const token = `tok${randomUUID().slice(0, 8)}`;
    const { id, itemId } = await meeting();
    const decided = await decide(id, itemId, `Hire one temp ${token}`);
    const original = decided.decisions[0].id;
    await f.send("post", `/${id}/close`, { body: { expectedVersion: decided.version } });
    const corrected = await f.send("post", `/${id}/decisions/${original}/corrections`, {
      actor: "attendee",
      body: { text: `Hire two temps ${token}` },
    });
    expect(corrected.status).toBe(201);
    const result = await search({ q: token });
    expect(result.total).toBe(2);
    const first = result.items.find((item) => item.decisionId === original);
    const second = result.items.find((item) => item.decisionId !== original);
    expect(first).toMatchObject({
      correctedByDecisionId: second?.decisionId,
      meetingStatus: "CLOSED",
    });
    expect(second).toMatchObject({
      correctsDecisionId: original,
      recordedBy: { staffId: f.staffIds.attendee },
    });
  });

  it("starts the next meeting with the open follow-up of the previous one", async () => {
    const first = await meeting({ participants: ["attendee", "colleague"] });
    const action = (title: string) => ({
      title,
      ownerStaffId: f.staffIds.attendee,
      dueAt: null,
      agendaItemId: first.itemId,
    });
    const open = await f.send("post", `/${first.id}/actions`, { body: action("Book the temp") });
    const done = await f.send("post", `/${first.id}/actions`, { body: action("Print the rota") });
    expect([open.status, done.status]).toEqual([201, 201]);
    const tasks = (await f.tasks.list({}, f.ctxOf("attendee"))).items as EmployeeTask[];
    const finished = tasks.find((task) => task.title === "Print the rota") as EmployeeTask;
    await f.tasks.command(
      "complete",
      finished.id,
      { version: finished.version },
      randomUUID(),
      f.ctxOf("attendee")
    );

    const copied = await f.send("post", `/${first.id}/copy`, {
      body: { startsAt: "2027-01-12T09:00:00Z" },
    });
    expect(copied.status).toBe(201);
    const nextId = copied.body.id as string;
    const previous = async (options: MeetingsSendOptions = {}, meetingId = nextId) => {
      const response = await f.send("get", `/${meetingId}/previous-actions`, options);
      expect(response.status).toBe(200);
      return response.body as MeetingPreviousActions;
    };

    const seen = await previous({ actor: "attendee" });
    expect(seen.previous).toEqual({
      meetingId: first.id,
      title: "Weekly operations",
      startsAt: "2027-01-05T09:00:00.000Z",
    });
    expect(seen.items).toHaveLength(1);
    expect(seen.items[0].task).toMatchObject({
      availability: "available",
      title: "Book the temp",
      status: "OPEN",
      owner: { staffId: f.staffIds.attendee },
    });
    expect(seen.unavailableCount).toBe(0);
    // The next meeting keeps no copy: its own record has no actions.
    expect(copied.body.actionCount).toBe(0);

    // A participant without access to Tasks learns only that follow-up exists.
    const withoutTasks = await previous({ actor: "colleague" });
    expect(withoutTasks).toMatchObject({ items: [], unavailableCount: 2 });
    expect(JSON.stringify(withoutTasks)).not.toContain("Book the temp");

    // The first meeting of a series has nothing before it.
    expect(await previous({}, first.id)).toEqual({
      previous: null,
      items: [],
      unavailableCount: 0,
    });

    // Someone who joins only the next meeting gets nothing from the one they did not attend.
    const narrower = await meeting({ participants: ["attendee"] });
    await f.send("post", `/${narrower.id}/actions`, {
      body: { ...action("Private follow-up"), agendaItemId: narrower.itemId },
    });
    const followOn = await f.send("post", `/${narrower.id}/copy`, {
      body: { startsAt: "2027-01-19T09:00:00Z" },
    });
    const widened = await f.send("patch", `/${followOn.body.id}`, {
      body: {
        title: followOn.body.title,
        startsAt: followOn.body.startsAt,
        durationMinutes: 30,
        organizerStaffId: f.staffIds.organizer,
        participantStaffIds: [f.staffIds.attendee, f.staffIds.colleague],
        expectedVersion: followOn.body.version,
      },
    });
    expect(widened.status).toBe(200);
    const newcomer = await previous({ actor: "colleague" }, followOn.body.id);
    expect(newcomer).toEqual({ previous: null, items: [], unavailableCount: 0 });

    // Once the task is done it drops off, with no write to either meeting.
    const remaining = (await f.tasks.list({}, f.ctxOf("attendee"))).items.find(
      (task: EmployeeTask) => task.title === "Book the temp"
    ) as EmployeeTask;
    await f.tasks.command(
      "complete",
      remaining.id,
      { version: remaining.version },
      randomUUID(),
      f.ctxOf("attendee")
    );
    expect((await previous({ actor: "attendee" })).items).toEqual([]);

    // Deleting the earlier meeting leaves the next one readable, with nothing carried over.
    const stored = await f.repo.getMeeting(
      { tenantId: f.tenantA, workspaceId: f.workspaceA },
      first.id
    );
    const deleted = await f.send("delete", `/${first.id}`, {
      body: { expectedVersion: stored?.version },
    });
    expect(deleted.status).toBe(200);
    expect(await previous({ actor: "attendee" })).toEqual({
      previous: null,
      items: [],
      unavailableCount: 0,
    });

    for (const options of [
      { actor: "outsider" },
      { actor: "manager", workspaceId: f.workspaceA2 },
    ] satisfies MeetingsSendOptions[]) {
      expect((await f.send("get", `/${nextId}/previous-actions`, options)).status).toBe(404);
    }
  });
});
