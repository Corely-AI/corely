import { describe, expect, it } from "vitest";
import { TEAM_MEETINGS_LIMITS, TeamMeetingSchema, type TeamMeeting } from "@corely/contracts";
import {
  agendaDraftRecords,
  noteRecords,
  readAgendaDraft,
  readMinutesDraft,
} from "../domain/assist-drafts";
import { closeMeeting, canSendMinutes, recordMinutes, type MeetingActor } from "../domain/meeting";
import { TeamMeetingsRuleViolation } from "../domain/team-meetings-rule-violation";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORGANIZER, ATTENDEE, OUTSIDER] = [id(1), id(2), id(3)];
const at = "2027-01-05T09:00:00.000Z";
const item = (n: number, title: string, extra: object = {}) => ({
  id: id(10 + n),
  title,
  ownerStaffId: null,
  notes: null,
  link: null,
  state: "ACCEPTED",
  done: false,
  addedByStaffId: ORGANIZER,
  createdAt: at,
  ...extra,
});
const meeting = (agenda: object[]): TeamMeeting =>
  TeamMeetingSchema.parse({
    id: id(100),
    workspaceId: "ws",
    version: 3,
    title: "Weekly operations",
    startsAt: at,
    durationMinutes: 30,
    organizerStaffId: ORGANIZER,
    participantStaffIds: [ORGANIZER, ATTENDEE],
    agenda,
    previousMeetingId: null,
    createdByUserId: "u",
    createdAt: at,
    updatedAt: at,
  });

describe("agenda drafts", () => {
  const previous = meeting([
    item(1, "Rota gaps", { notes: "No cover for the late shift" }),
    item(2, "Uniforms", { done: true }),
    item(3, "Suggested only", { state: "PROPOSED" }),
  ]);
  const records = agendaDraftRecords(previous, [{ actionId: id(50), title: "Book the temp" }]);

  it("offers only unfinished accepted items and open tasks as sources", () => {
    expect(records).toEqual([
      {
        id: 1,
        kind: "agenda-item",
        sourceId: id(11),
        text: "Rota gaps\nNo cover for the late shift",
      },
      { id: 2, kind: "action", sourceId: id(50), text: "Book the temp" },
    ]);
    expect(agendaDraftRecords(meeting([item(1, "Done", { done: true })]), [])).toEqual([]);
  });

  it("keeps an entry only with a known source, marks it unconfirmed and shows the source", () => {
    const reply = JSON.stringify({
      items: [
        { title: "  Late shift   cover ", notes: "Still open.", source: 1 },
        { title: "Temp booking", source: 2 },
        { title: "Invented topic", source: 7 },
        { title: "", source: 1 },
      ],
    });
    expect(readAgendaDraft(reply, records, [])).toEqual([
      {
        title: "Late shift cover",
        notes: "Still open.",
        source: { kind: "agenda-item", id: id(11), text: "Rota gaps No cover for the late shift" },
        unconfirmed: true,
      },
      {
        title: "Temp booking",
        notes: null,
        source: { kind: "action", id: id(50), text: "Book the temp" },
        unconfirmed: true,
      },
    ]);
  });

  it("drops what is already on the agenda or repeated in the draft", () => {
    const reply = JSON.stringify({
      items: [
        { title: "rota GAPS", source: 1 },
        { title: "Temp booking", source: 2 },
        { title: "temp  booking", source: 2 },
      ],
    });
    expect(readAgendaDraft(reply, records, ["Rota gaps"])?.map((entry) => entry.title)).toEqual([
      "Temp booking",
    ]);
  });

  it("reads a fenced reply, bounds its size and rejects anything that is not the agreed shape", () => {
    expect(
      readAgendaDraft('```json\n{"items":[{"title":"Temp","source":2}]}\n```', records, [])
    ).toHaveLength(1);
    const many = JSON.stringify({
      items: Array.from({ length: 60 }, (_, n) => ({ title: `Topic ${n}`, source: 1 })),
    });
    expect(readAgendaDraft(many, records, [])).toHaveLength(TEAM_MEETINGS_LIMITS.draftItemsMax);
    const long = JSON.stringify({ items: [{ title: "x".repeat(900), source: 1 }] });
    expect(readAgendaDraft(long, records, [])?.[0].title).toHaveLength(
      TEAM_MEETINGS_LIMITS.itemTitleMax
    );
    for (const bad of ["Sure! Here is the agenda.", "[]", '{"items":"none"}', ""]) {
      expect(readAgendaDraft(bad, records, [])).toBeNull();
    }
    expect(readAgendaDraft('{"items":[]}', records, [])).toEqual([]);
  });
});

describe("minutes drafts", () => {
  const current = meeting([
    item(1, "Rota gaps", {
      notes: "We agreed to hire one temp for Friday.\nSam will   book the temp.",
    }),
    item(2, "No notes here"),
    item(3, "Suggested", { state: "PROPOSED", notes: "Not accepted yet" }),
  ]);
  const records = noteRecords(current);

  it("reads only accepted items that carry notes", () => {
    expect(records).toEqual([
      {
        id: 1,
        agendaItemId: id(11),
        title: "Rota gaps",
        notes: "We agreed to hire one temp for Friday.\nSam will   book the temp.",
      },
    ]);
  });

  it("keeps a decision or task only when its quote occurs in the note", () => {
    const reply = JSON.stringify({
      decisions: [
        {
          source: 1,
          text: "Hire one temp for Friday.",
          quote: "AGREED to hire one temp for friday",
        },
        { source: 1, text: "Everyone gets a raise.", quote: "everyone gets a raise" },
        { source: 4, text: "From nowhere.", quote: "agreed to hire one temp" },
        { source: 1, text: "Hire one temp for Friday.", quote: "hire one temp" },
      ],
      actions: [
        { source: 1, title: "Book the temp", quote: "Sam will book the temp" },
        { source: 1, title: "Fire Sam", quote: "Sam should be fired" },
        { source: 1, title: "Quote missing", quote: "" },
      ],
    });
    expect(readMinutesDraft(reply, records)).toEqual({
      decisions: [
        {
          agendaItemId: id(11),
          text: "Hire one temp for Friday.",
          source: {
            agendaItemId: id(11),
            agendaItemTitle: "Rota gaps",
            excerpt: "AGREED to hire one temp for friday",
          },
          unconfirmed: true,
        },
      ],
      actions: [
        {
          agendaItemId: id(11),
          title: "Book the temp",
          source: {
            agendaItemId: id(11),
            agendaItemTitle: "Rota gaps",
            excerpt: "Sam will book the temp",
          },
          unconfirmed: true,
        },
      ],
    });
  });

  it("drafts no assignee, due date or measure of a person", () => {
    const reply = JSON.stringify({
      decisions: [],
      actions: [
        {
          source: 1,
          title: "Book the temp",
          quote: "Sam will book the temp",
          ownerStaffId: id(2),
          dueAt: at,
          attendanceScore: 4,
        },
      ],
    });
    expect(Object.keys(readMinutesDraft(reply, records)?.actions[0] ?? {}).sort()).toEqual([
      "agendaItemId",
      "source",
      "title",
      "unconfirmed",
    ]);
  });

  it("rejects a reply that is not the agreed shape", () => {
    for (const bad of ["Here are the minutes.", '{"decisions":"none"}', "null"]) {
      expect(readMinutesDraft(bad, records)).toBeNull();
    }
    expect(readMinutesDraft("{}", records)).toEqual({ decisions: [], actions: [] });
  });
});

describe("sending minutes", () => {
  const organizer: MeetingActor = { userId: "u-org", staffId: ORGANIZER, canManage: false };
  const attendee: MeetingActor = { userId: "u-att", staffId: ATTENDEE, canManage: false };
  const manager: MeetingActor = { userId: "u-man", staffId: null, canManage: true };
  const open = meeting([item(1, "Rota gaps")]);
  const closed = closeMeeting(open, organizer, at);
  const code = (action: () => unknown) => {
    try {
      action();
    } catch (error) {
      return error instanceof TeamMeetingsRuleViolation ? error.code : `unexpected: ${error}`;
    }
    return "no error";
  };
  const send = (target: TeamMeeting, actor: MeetingActor, recipients = [ATTENDEE], n = 1) =>
    recordMinutes(target, { text: "Minutes text", recipientStaffIds: recipients }, actor, {
      id: id(200 + n),
      now: at,
    });

  it("is for the organizer or a manager, once the meeting is closed", () => {
    expect(canSendMinutes(open, organizer)).toBe(false);
    expect(canSendMinutes(closed, organizer)).toBe(true);
    expect(canSendMinutes(closed, manager)).toBe(true);
    expect(canSendMinutes(closed, attendee)).toBe(false);
    expect(code(() => send(open, organizer))).toBe("MEETING_NOT_CLOSED");
    expect(code(() => send(closed, attendee))).toBe("NOT_ALLOWED");
  });

  it("keeps the exact text with who sent it and who was notified", () => {
    const sent = send(closed, organizer);
    expect(sent.minutes).toEqual([
      {
        id: id(201),
        text: "Minutes text",
        sentAt: at,
        sentByStaffId: ORGANIZER,
        sentByUserId: "u-org",
        recipientStaffIds: [ATTENDEE],
      },
    ]);
    expect(sent.version).toBe(closed.version + 1);
    expect(sent.decisions).toEqual(closed.decisions);
    expect(send(sent, manager, [ORGANIZER, ATTENDEE], 2).minutes).toHaveLength(2);
  });

  it("refuses a recipient who is not a participant, and an empty audience", () => {
    expect(code(() => send(closed, organizer, [ATTENDEE, OUTSIDER]))).toBe("NO_MINUTES_RECIPIENTS");
    expect(code(() => send(closed, organizer, []))).toBe("NO_MINUTES_RECIPIENTS");
  });

  it("bounds how often minutes are sent", () => {
    let current = closed;
    for (let n = 1; n <= TEAM_MEETINGS_LIMITS.minutesPerMeeting; n += 1) {
      current = send(current, organizer, [ATTENDEE], n);
    }
    expect(code(() => send(current, organizer, [ATTENDEE], 99))).toBe("MINUTES_LIMIT_EXCEEDED");
  });
});
