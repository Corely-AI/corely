import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import type { TeamMeetingDetail } from "@corely/contracts";
import {
  teamMeetingsFixture,
  teamMeetingsTestDatabase,
  type MeetingsSendOptions,
  type TeamMeetingsFixture,
} from "./team-meetings-fixture";

const url = teamMeetingsTestDatabase();

describe.skipIf(!url)("Team meetings against disposable PostgreSQL", { timeout: 60000 }, () => {
  let prisma: PrismaService;
  let f: TeamMeetingsFixture;

  const input = (overrides: object = {}) => ({
    title: "Weekly operations",
    startsAt: "2027-01-05T09:00:00+01:00",
    durationMinutes: 30,
    organizerStaffId: f.staffIds.organizer,
    participantStaffIds: [f.staffIds.attendee],
    ...overrides,
  });
  const create = async (overrides: object = {}, options: MeetingsSendOptions = {}) => {
    const response = await f.send("post", "", { body: input(overrides), ...options });
    expect(response.status).toBe(201);
    return response.body as TeamMeetingDetail;
  };
  const addItem = async (
    meetingId: string,
    body: object = { title: "Rota gaps" },
    options: MeetingsSendOptions = {}
  ) => {
    const response = await f.send("post", `/${meetingId}/agenda`, { body, ...options });
    expect(response.status).toBe(201);
    return response.body as TeamMeetingDetail;
  };
  const stored = (id: string) =>
    f.repo.getMeeting({ tenantId: f.tenantA, workspaceId: f.workspaceA }, id);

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

  it("creates a meeting with an organizer and participants from the staff directory", async () => {
    const meeting = await create();
    expect(meeting).toMatchObject({
      title: "Weekly operations",
      startsAt: "2027-01-05T08:00:00.000Z",
      durationMinutes: 30,
      version: 1,
      previousMeetingId: null,
      organizer: { staffId: f.staffIds.organizer, displayName: "Staff organizer", archived: false },
      viewerStaffId: f.staffIds.organizer,
      access: { canManage: false, canEdit: true, canPropose: true },
    });
    expect(meeting.participants.map((person) => person.staffId)).toEqual([
      f.staffIds.organizer,
      f.staffIds.attendee,
    ]);
    expect(meeting).not.toHaveProperty("createdByUserId");

    const options = await f.send("get", "/staff-options");
    expect(options.body.items.map((item: { displayName: string }) => item.displayName)).toEqual([
      "Staff attendee",
      "Staff colleague",
      "Staff organizer",
      "Staff taskReader",
    ]);
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, entityId: meeting.id },
    });
    expect(audit.map((row) => row.action)).toEqual(["team-meetings.meeting.created"]);
  });

  it("shows a meeting only to its participants and to meeting managers", async () => {
    const meeting = await create({ title: "Private planning" });
    for (const actor of ["organizer", "attendee", "manager"] as const) {
      const detail = await f.send("get", `/${meeting.id}`, { actor });
      expect(detail.status, actor).toBe(200);
      const list = await f.send("get", "?when=all&q=private", { actor });
      expect(
        list.body.items.map((item: { id: string }) => item.id),
        actor
      ).toContain(meeting.id);
    }
    const attendee = await f.send("get", `/${meeting.id}`, { actor: "attendee" });
    expect(attendee.body.access).toEqual({
      canManage: false,
      canEdit: false,
      canPropose: true,
      canRecordDecisions: true,
      canCorrectDecisions: false,
      canClose: false,
      canDelete: false,
      canCopy: false,
      assistance: true,
    });

    for (const actor of ["colleague", "noProfile"] as const) {
      const detail = await f.send("get", `/${meeting.id}`, { actor });
      expect(detail.status, actor).toBe(404);
      expect(detail.body.code).toBe("TeamMeetings:MEETING_NOT_FOUND");
      const list = await f.send("get", "?when=all", { actor });
      expect(list.status).toBe(200);
      expect(list.body.items, actor).toEqual([]);
      const write = await f.send("post", `/${meeting.id}/agenda`, {
        actor,
        body: { title: "Uninvited" },
      });
      expect(write.status, actor).toBe(404);
    }
  });

  it("refuses accounts without the permission, and everyone while the app is off", async () => {
    const meeting = await create();
    for (const actor of ["bystander", "manageOnly"] as const) {
      expect((await f.send("get", "", { actor })).status, actor).toBe(403);
      expect((await f.send("get", `/${meeting.id}`, { actor })).status, actor).toBe(403);
      expect((await f.send("get", "/staff-options", { actor })).status, actor).toBe(403);
      expect((await f.send("post", "", { actor, body: input() })).status, actor).toBe(403);
    }
    const noProfile = await f.send("post", "", { actor: "noProfile", body: input() });
    expect(noProfile.status).toBe(403);
    expect(noProfile.body.code).toBe("TeamMeetings:STAFF_PROFILE_REQUIRED");
    const forOther = await f.send("post", "", { actor: "attendee", body: input() });
    expect(forOther.status).toBe(403);
    expect(forOther.body.code).toBe("TeamMeetings:ORGANIZER_REQUIRED");
    const byManager = await f.send("post", "", { actor: "manager", body: input() });
    expect(byManager.status).toBe(201);

    await f.setAppEnabled("team-meetings", f.tenantA, false);
    try {
      expect((await f.send("get", `/${meeting.id}`)).status).toBe(403);
      expect((await f.send("get", "", { actor: "manager" })).status).toBe(403);
      expect((await f.send("post", "", { body: input() })).status).toBe(403);
    } finally {
      await f.setAppEnabled("team-meetings", f.tenantA, true);
    }
    // Participants are People profiles: the platform keeps People on while meetings depend on it.
    await expect(f.setAppEnabled("people", f.tenantA, false)).rejects.toThrow(
      /dependent apps are enabled/
    );
    expect((await f.send("get", `/${meeting.id}`)).status).toBe(200);
  });

  it("rejects meetings from another workspace or tenant on read and write", async () => {
    const meeting = await create();
    const item = (await addItem(meeting.id)).agenda[0];
    for (const options of [
      { actor: "manager", workspaceId: f.workspaceA2 },
      { actor: "organizer", workspaceId: f.workspaceA2 },
      { actor: "outsider" },
    ] as MeetingsSendOptions[]) {
      const label = JSON.stringify(options);
      expect((await f.send("get", `/${meeting.id}`, options)).status, label).toBe(404);
      const list = await f.send("get", "?when=all", options);
      expect(list.body.items, label).toEqual([]);
      const writes = [
        f.send("patch", `/${meeting.id}`, {
          ...options,
          body: { ...input(), expectedVersion: 2 },
        }),
        f.send("post", `/${meeting.id}/agenda`, { ...options, body: { title: "Foreign" } }),
        f.send("post", `/${meeting.id}/copy`, {
          ...options,
          body: { startsAt: "2027-01-12T08:00:00.000Z" },
        }),
        f.send("delete", `/${meeting.id}/agenda/${item.id}`, {
          ...options,
          body: { expectedVersion: 2 },
        }),
      ];
      for (const response of await Promise.all(writes)) {
        expect(response.status, label).toBe(404);
      }
    }
    // Another tenant's user is stopped before the use case when naming this workspace.
    const crossTenant = await f.send("get", `/${meeting.id}`, {
      actor: "outsider",
      workspaceId: f.workspaceA,
    });
    expect([403, 404]).toContain(crossTenant.status);
    expect((await stored(meeting.id))?.version).toBe(2);

    const foreignStaff = await f.addStaff("Other workspace", { workspaceId: f.workspaceA2 });
    const response = await f.send("post", "", {
      body: input({ participantStaffIds: [foreignStaff] }),
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("TeamMeetings:STAFF_UNAVAILABLE");
  });

  it("lets the organizer add, edit, reorder and remove items, and participants suggest them", async () => {
    const meeting = await create();
    let current = await addItem(meeting.id, {
      title: "Rota gaps",
      ownerStaffId: f.staffIds.attendee,
      notes: "Two open shifts on Friday",
    });
    current = await addItem(meeting.id, { title: "Supplier visit" });
    expect(current.agenda.map((item) => [item.title, item.state])).toEqual([
      ["Rota gaps", "ACCEPTED"],
      ["Supplier visit", "ACCEPTED"],
    ]);
    expect(current.agenda[0].owner).toMatchObject({ displayName: "Staff attendee" });

    current = await addItem(meeting.id, { title: "Parking" }, { actor: "attendee" });
    const suggestion = current.agenda[2];
    expect(suggestion).toMatchObject({
      state: "PROPOSED",
      canEdit: true,
      addedBy: { staffId: f.staffIds.attendee },
    });
    expect(current.agenda[0].canEdit).toBe(false);

    const byAttendee = await f.send("patch", `/${meeting.id}/agenda/${current.agenda[0].id}`, {
      actor: "attendee",
      body: {
        title: "Changed",
        ownerStaffId: null,
        notes: null,
        link: null,
        done: false,
        expectedVersion: current.version,
      },
    });
    expect(byAttendee.status).toBe(403);

    const accepted = await f.send("post", `/${meeting.id}/agenda/${suggestion.id}/accept`, {
      body: { expectedVersion: current.version },
    });
    expect(accepted.status).toBe(201);
    current = accepted.body;
    expect(current.agenda[2].state).toBe("ACCEPTED");

    const edited = await f.send("patch", `/${meeting.id}/agenda/${current.agenda[1].id}`, {
      body: {
        title: "Supplier visit on Thursday",
        ownerStaffId: f.staffIds.organizer,
        notes: "Confirm the time",
        link: null,
        done: true,
        expectedVersion: current.version,
      },
    });
    expect(edited.status).toBe(200);
    current = edited.body;
    expect(current.agenda[1]).toMatchObject({ title: "Supplier visit on Thursday", done: true });

    const order = [current.agenda[2].id, current.agenda[0].id, current.agenda[1].id];
    const reordered = await f.send("put", `/${meeting.id}/agenda/order`, {
      body: { itemIds: order, expectedVersion: current.version },
    });
    expect(reordered.status).toBe(200);
    current = reordered.body;
    expect(current.agenda.map((item) => item.id)).toEqual(order);
    const attendeeOrder = await f.send("put", `/${meeting.id}/agenda/order`, {
      actor: "attendee",
      body: { itemIds: [...order].reverse(), expectedVersion: current.version },
    });
    expect(attendeeOrder.status).toBe(403);

    const removed = await f.send("delete", `/${meeting.id}/agenda/${order[0]}`, {
      body: { expectedVersion: current.version },
    });
    expect(removed.status).toBe(200);
    expect(removed.body.agenda.map((item: { id: string }) => item.id)).toEqual(order.slice(1));

    const outsideOwner = await f.send("post", `/${meeting.id}/agenda`, {
      body: { title: "Led by a guest", ownerStaffId: f.staffIds.colleague },
    });
    expect(outsideOwner.status).toBe(400);
    expect(outsideOwner.body.code).toBe("TeamMeetings:OWNER_NOT_PARTICIPANT");
  });

  it("links a procedure or document only for a reader allowed to open it, storing the id alone", async () => {
    const meeting = await create();
    const procedure = { kind: "procedure", id: randomUUID() } as const;
    const document = { kind: "document", id: "doc_handbook-2027" } as const;

    const refused = await f.send("post", `/${meeting.id}/agenda`, {
      body: { title: "Opening checklist", link: procedure },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe("TeamMeetings:LINK_UNAVAILABLE");
    expect((await stored(meeting.id))?.agenda).toEqual([]);

    f.allowLink("organizer", procedure);
    f.allowLink("organizer", document);
    let current = await addItem(meeting.id, { title: "Opening checklist", link: procedure });
    current = await addItem(meeting.id, { title: "Handbook", link: document });
    expect(current.agenda.map((item) => item.link)).toEqual([
      { ...procedure, status: "available", title: `Title of ${procedure.id}` },
      { ...document, status: "available", title: `Title of ${document.id}` },
    ]);
    expect((await stored(meeting.id))?.agenda.map((item) => item.link)).toEqual([
      procedure,
      document,
    ]);

    // A participant who may not open the target learns its kind, not its id or title.
    const attendee = await f.send("get", `/${meeting.id}`, { actor: "attendee" });
    expect(attendee.body.agenda.map((item: { link: unknown }) => item.link)).toEqual([
      { kind: "procedure", status: "unavailable" },
      { kind: "document", status: "unavailable" },
    ]);

    // Keeping a link needs no new check; changing it to an unreadable target is refused.
    const item = current.agenda[0];
    const keep = await f.send("patch", `/${meeting.id}/agenda/${item.id}`, {
      actor: "manager",
      body: {
        title: "Opening checklist v2",
        ownerStaffId: null,
        notes: null,
        link: procedure,
        done: false,
        expectedVersion: current.version,
      },
    });
    expect(keep.status).toBe(200);
    const swap = await f.send("patch", `/${meeting.id}/agenda/${item.id}`, {
      body: {
        title: "Opening checklist v2",
        ownerStaffId: null,
        notes: null,
        link: { kind: "document", id: "doc_private" },
        done: false,
        expectedVersion: keep.body.version,
      },
    });
    expect(swap.status).toBe(400);
    expect(swap.body.code).toBe("TeamMeetings:LINK_UNAVAILABLE");

    // Someone who may not open the target cannot resend its id. Leaving the link out keeps it.
    const done = await f.send("patch", `/${meeting.id}/agenda/${item.id}`, {
      actor: "manager",
      body: {
        title: "Opening checklist v2",
        ownerStaffId: null,
        notes: null,
        done: true,
        expectedVersion: keep.body.version,
      },
    });
    expect(done.status).toBe(200);
    expect(done.body.agenda[0]).toMatchObject({
      done: true,
      link: { kind: "procedure", status: "unavailable" },
    });
    expect((await stored(meeting.id))?.agenda[0].link).toEqual(procedure);
    // `null` still removes it.
    const unlinked = await f.send("patch", `/${meeting.id}/agenda/${item.id}`, {
      actor: "manager",
      body: {
        title: "Opening checklist v2",
        ownerStaffId: null,
        notes: null,
        link: null,
        done: true,
        expectedVersion: done.body.version,
      },
    });
    expect(unlinked.status).toBe(200);
    expect((await stored(meeting.id))?.agenda[0].link).toBeNull();

    const unknownField = await f.send("post", `/${meeting.id}/agenda`, {
      body: { title: "Copy", link: { ...procedure, title: "Smuggled content" } },
    });
    expect(unknownField.status).toBe(400);
  });

  it("reports concurrent edits instead of overwriting them", async () => {
    const meeting = await create();
    const current = await addItem(meeting.id);
    const edit = (title: string, expectedVersion: number, actor: "organizer" | "manager") =>
      f.send("patch", `/${meeting.id}/agenda/${current.agenda[0].id}`, {
        actor,
        body: { title, ownerStaffId: null, notes: null, link: null, done: false, expectedVersion },
      });

    const [first, second] = await Promise.all([
      edit("Edited by the organizer", current.version, "organizer"),
      edit("Edited by a manager", current.version, "manager"),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    const winner = first.status === 200 ? first : second;
    expect(loser.body.code).toBe("TeamMeetings:STALE_VERSION");
    const after = await stored(meeting.id);
    expect(after?.version).toBe(current.version + 1);
    expect(after?.agenda[0].title).toBe(winner.body.agenda[0].title);

    for (const response of [
      await f.send("patch", `/${meeting.id}`, {
        body: { ...input({ title: "Stale title" }), expectedVersion: current.version },
      }),
      await f.send("put", `/${meeting.id}/agenda/order`, {
        body: { itemIds: [current.agenda[0].id], expectedVersion: current.version },
      }),
      await f.send("delete", `/${meeting.id}/agenda/${current.agenda[0].id}`, {
        body: { expectedVersion: current.version },
      }),
    ]) {
      expect(response.status).toBe(409);
      expect(response.body.code).toBe("TeamMeetings:STALE_VERSION");
    }
    expect((await stored(meeting.id))?.title).toBe("Weekly operations");

    // Adding is append-only: two people adding at once both succeed.
    const adds = await Promise.all([
      f.send("post", `/${meeting.id}/agenda`, { body: { title: "A" } }),
      f.send("post", `/${meeting.id}/agenda`, { actor: "attendee", body: { title: "B" } }),
    ]);
    expect(adds.map((response) => response.status)).toEqual([201, 201]);
    expect((await stored(meeting.id))?.agenda).toHaveLength(3);
  });

  it("runs a retried command once and refuses a reused key with other input", async () => {
    const key = randomUUID();
    const first = await f.send("post", "", { body: input({ title: "Retried" }), key });
    const retry = await f.send("post", "", { body: input({ title: "Retried" }), key });
    expect([first.status, retry.status]).toEqual([201, 201]);
    expect(retry.body.id).toBe(first.body.id);
    const list = await f.send("get", "?when=all&q=retried");
    expect(list.body.total).toBe(1);

    const reused = await f.send("post", "", { body: input({ title: "Something else" }), key });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("TeamMeetings:IDEMPOTENCY_KEY_REUSED");
    // The key belongs to the user who used it.
    const otherUser = await f.send("post", "", {
      actor: "manager",
      body: input({ title: "Manager's own" }),
      key,
    });
    expect(otherUser.status).toBe(201);
    expect(otherUser.body.id).not.toBe(first.body.id);

    const itemKey = randomUUID();
    await f.send("post", `/${first.body.id}/agenda`, { body: { title: "Once" }, key: itemKey });
    const again = await f.send("post", `/${first.body.id}/agenda`, {
      body: { title: "Once" },
      key: itemKey,
    });
    expect(again.body.agenda).toHaveLength(1);

    const missing = await f.send("post", "", { body: input(), key: "" });
    expect(missing.status).toBe(400);
  });

  it("answers a retry from its record when the linked app cannot answer", async () => {
    const meeting = await create();
    const link = { kind: "procedure" as const, id: "retried-procedure" };
    f.allowLink("organizer", link);
    const key = randomUUID();
    const body = { title: "Retried", link };
    expect((await f.send("post", `/${meeting.id}/agenda`, { body, key })).status).toBe(201);
    f.setLinksDown(true);
    try {
      const retried = await f.send("post", `/${meeting.id}/agenda`, { body, key });
      expect(retried.status).toBe(201);
      expect(retried.body.agenda).toHaveLength(1);
      // The title cannot be read either: only the link is missing from the answer.
      expect(retried.body.agenda[0].link).toEqual({ kind: "procedure", status: "unavailable" });
      expect((await f.send("get", `/${meeting.id}`)).status).toBe(200);
      // A new command needs the answer, so it fails and stores nothing.
      expect((await f.send("post", `/${meeting.id}/agenda`, { body })).status).toBe(500);
      // Without a link there is nothing to ask for.
      expect(
        (await f.send("post", `/${meeting.id}/agenda`, { body: { title: "No link" } })).status
      ).toBe(201);
    } finally {
      f.setLinksDown(false);
    }
    expect((await stored(meeting.id))?.agenda.map((item) => item.title)).toEqual([
      "Retried",
      "No link",
    ]);
    const recovered = await f.send("get", `/${meeting.id}`);
    expect(recovered.body.agenda[0].link).toMatchObject({ ...link, status: "available" });
  });

  it("lets only a manager hand a meeting to another organizer", async () => {
    const meeting = await create();
    const body = {
      ...input({
        organizerStaffId: f.staffIds.attendee,
        participantStaffIds: [f.staffIds.organizer, f.staffIds.attendee],
      }),
      expectedVersion: meeting.version,
    };
    const refused = await f.send("patch", `/${meeting.id}`, { body });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("TeamMeetings:ORGANIZER_REQUIRED");
    const handedOver = await f.send("patch", `/${meeting.id}`, { actor: "manager", body });
    expect(handedOver.status).toBe(200);
    expect(handedOver.body.organizer.staffId).toBe(f.staffIds.attendee);
  });

  it("counts the agenda for a list without loading its notes", async () => {
    const meeting = await create({ title: "Counted kappa" });
    await addItem(meeting.id, { title: "Open", notes: "Long notes" });
    const current = await addItem(meeting.id, { title: "Finished" });
    await f.send("patch", `/${meeting.id}/agenda/${current.agenda[1].id}`, {
      body: {
        title: "Finished",
        ownerStaffId: null,
        notes: null,
        done: true,
        expectedVersion: current.version,
      },
    });
    const listed = await f.send("get", "?q=kappa&when=all");
    expect(listed.body.items).toMatchObject([{ agendaItemCount: 2, openAgendaItemCount: 1 }]);
    const overviews = await f.repo.listOverviews({
      tenantId: f.tenantA,
      workspaceId: f.workspaceA,
    });
    expect(overviews.find((entry) => entry.id === meeting.id)).not.toHaveProperty("agenda");
    expect(JSON.stringify(overviews)).not.toContain("Long notes");
  });

  it("copies a meeting with the same participants and the unfinished agenda items", async () => {
    const source = await create({ title: "Monday stand-up" });
    let current = await addItem(source.id, { title: "Finished topic" });
    current = await addItem(source.id, { title: "Open topic", notes: "Carry over" });
    current = await addItem(source.id, { title: "Suggestion" }, { actor: "attendee" });
    const done = await f.send("patch", `/${source.id}/agenda/${current.agenda[0].id}`, {
      body: {
        title: "Finished topic",
        ownerStaffId: null,
        notes: null,
        link: null,
        done: true,
        expectedVersion: current.version,
      },
    });
    expect(done.status).toBe(200);

    const denied = await f.send("post", `/${source.id}/copy`, {
      actor: "attendee",
      body: { startsAt: "2027-01-11T08:00:00.000Z" },
    });
    expect(denied.status).toBe(403);

    const copied = await f.send("post", `/${source.id}/copy`, {
      body: { startsAt: "2027-01-11T09:00:00+01:00" },
    });
    expect(copied.status).toBe(201);
    const next = copied.body as TeamMeetingDetail;
    expect(next).toMatchObject({
      title: "Monday stand-up",
      startsAt: "2027-01-11T08:00:00.000Z",
      durationMinutes: 30,
      version: 1,
      previousMeetingId: source.id,
    });
    expect(next.id).not.toBe(source.id);
    expect(next.participants.map((person) => person.staffId)).toEqual(
      source.participants.map((person) => person.staffId)
    );
    expect(next.agenda.map((item) => [item.title, item.state, item.done, item.notes])).toEqual([
      ["Open topic", "ACCEPTED", false, "Carry over"],
      ["Suggestion", "PROPOSED", false, null],
    ]);
    const sourceIds = done.body.agenda.map((item: { id: string }) => item.id);
    expect(next.agenda.some((item) => sourceIds.includes(item.id))).toBe(false);
    // The source keeps everything.
    expect((await stored(source.id))?.agenda).toHaveLength(3);
    const summary = await f.send("get", "?when=all&q=monday", { actor: "attendee" });
    expect(summary.body.items.map((item: { id: string }) => item.id).sort()).toEqual(
      [source.id, next.id].sort()
    );
  });

  it("keeps an archived participant but accepts only active staff as new ones", async () => {
    const leaving = await f.addStaff("Leaving soon");
    const meeting = await create({ participantStaffIds: [leaving] });
    await f.archiveStaff(leaving);

    const added = await f.send("patch", `/${meeting.id}`, {
      body: {
        ...input({ participantStaffIds: [leaving, f.staffIds.attendee] }),
        expectedVersion: meeting.version,
      },
    });
    expect(added.status).toBe(200);
    expect(added.body.participants).toContainEqual({
      staffId: leaving,
      displayName: "Leaving soon",
      archived: true,
    });
    const handover = {
      ...input({
        organizerStaffId: leaving,
        participantStaffIds: [f.staffIds.organizer, f.staffIds.attendee],
      }),
      expectedVersion: added.body.version,
    };
    const refused = await f.send("patch", `/${meeting.id}`, { actor: "manager", body: handover });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe("TeamMeetings:STAFF_UNAVAILABLE");
    expect((await stored(meeting.id))?.organizerStaffId).toBe(f.staffIds.organizer);
    const options = await f.send("get", "/staff-options");
    expect(options.body.items.map((item: { id: string }) => item.id)).not.toContain(leaving);

    const fresh = await f.send("post", "", { body: input({ participantStaffIds: [leaving] }) });
    expect(fresh.status).toBe(400);
    expect(fresh.body.code).toBe("TeamMeetings:STAFF_UNAVAILABLE");
  });

  it("leaves archived staff out of the next meeting", async () => {
    const leaving = await f.addStaff("Left before the next one");
    const source = await create({ participantStaffIds: [leaving, f.staffIds.attendee] });
    await addItem(source.id, { title: "Handover", ownerStaffId: leaving });
    await f.archiveStaff(leaving);
    const copied = await f.send("post", `/${source.id}/copy`, {
      body: { startsAt: "2027-01-12T09:00:00.000Z" },
    });
    expect(copied.status).toBe(201);
    expect(copied.body.participants.map((person: { staffId: string }) => person.staffId)).toEqual([
      f.staffIds.organizer,
      f.staffIds.attendee,
    ]);
    expect(copied.body.agenda).toMatchObject([{ title: "Handover", owner: null }]);
    expect((await stored(source.id))?.participantStaffIds).toContain(leaving);
  });

  it("names the previous meeting only while the reader can open it", async () => {
    const first = await create({ title: "Series chain", participantStaffIds: [] });
    const copied = await f.send("post", `/${first.id}/copy`, {
      body: { startsAt: "2027-01-12T09:00:00.000Z" },
    });
    const next = copied.body as TeamMeetingDetail;
    await f.send("patch", `/${next.id}`, {
      body: {
        ...input({ title: "Series chain", participantStaffIds: [f.staffIds.attendee] }),
        expectedVersion: next.version,
      },
    });
    const previousFor = async (actor: "organizer" | "attendee" | "manager") => {
      const detail = await f.send("get", `/${next.id}`, { actor });
      const list = await f.send("get", "?when=all&q=series chain", { actor });
      const summary = list.body.items.find((item: { id: string }) => item.id === next.id);
      expect(summary.previousMeetingId, actor).toBe(detail.body.previousMeetingId);
      return detail.body.previousMeetingId;
    };
    expect(await previousFor("organizer")).toBe(first.id);
    expect(await previousFor("manager")).toBe(first.id);
    // Someone who did not attend it learns nothing about it.
    expect(await previousFor("attendee")).toBeNull();
    expect((await stored(next.id))?.previousMeetingId).toBe(first.id);
  });

  it("serves many writers at once on a meeting with linked records", async () => {
    const meeting = await create();
    const link = { kind: "procedure" as const, id: "busy-procedure" };
    f.allowLink("organizer", link);
    await addItem(meeting.id, { title: "Linked", link });
    // More writers than the connection pool has connections: reading the linked titles while
    // holding the workspace lock would leave the lock holder waiting for a connection.
    const writers = await Promise.all(
      Array.from({ length: 25 }, (_, index) =>
        f.send("post", `/${meeting.id}/agenda`, { body: { title: `Topic ${index}`, link } })
      )
    );
    expect(writers.map((response) => response.status)).toEqual(Array(25).fill(201));
    expect((await stored(meeting.id))?.agenda).toHaveLength(26);
  });

  it("saves nothing when the audit record cannot be written", async () => {
    const meeting = await create();
    f.failNextAuditWrite();
    const failed = await f.send("post", `/${meeting.id}/agenda`, { body: { title: "Lost" } });
    expect(failed.status).toBe(500);
    expect((await stored(meeting.id))?.agenda).toEqual([]);
    expect((await stored(meeting.id))?.version).toBe(1);
  });

  it("separates upcoming from past meetings and rejects unknown fields", async () => {
    const past = await create({ title: "Retro zeta", startsAt: "2026-12-01T09:00:00.000Z" });
    const soon = await create({ title: "Plan zeta", startsAt: "2027-02-01T09:00:00.000Z" });
    const upcoming = await f.send("get", "?q=zeta");
    expect(upcoming.body.items.map((item: { id: string }) => item.id)).toEqual([soon.id]);
    const earlier = await f.send("get", "?q=zeta&when=past");
    expect(earlier.body.items.map((item: { id: string }) => item.id)).toEqual([past.id]);
    expect(earlier.body.access).toEqual({ canManage: false, canCreate: true });

    const extra = await f.send("post", "", { body: input({ attendanceScore: 5 }) });
    expect(extra.status).toBe(400);
    expect((await f.send("get", "?pageSize=500")).status).toBe(400);
  });
});
