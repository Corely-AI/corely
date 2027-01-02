import { describe, expect, it } from "vitest";
import type { TeamMeeting } from "@corely/contracts";
import {
  acceptAgendaItem,
  addAgendaItem,
  canEditAgendaItem,
  canReadMeeting,
  copyMeeting,
  createMeeting,
  hasEnded,
  removeAgendaItem,
  reorderAgenda,
  updateAgendaItem,
  updateMeeting,
  type MeetingActor,
} from "../domain/meeting";
import { TeamMeetingsRuleViolation } from "../domain/team-meetings-rule-violation";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORGANIZER, ATTENDEE, COLLEAGUE] = [id(1), id(2), id(3)];
const organizer: MeetingActor = { userId: "u-org", staffId: ORGANIZER, canManage: false };
const attendee: MeetingActor = { userId: "u-att", staffId: ATTENDEE, canManage: false };
const colleague: MeetingActor = { userId: "u-col", staffId: COLLEAGUE, canManage: false };
const manager: MeetingActor = { userId: "u-man", staffId: null, canManage: true };
const now = "2027-01-04T09:00:00.000Z";
const later = "2027-01-04T10:00:00.000Z";

const meeting = (overrides: Partial<TeamMeeting> = {}): TeamMeeting => ({
  ...createMeeting(
    {
      title: "Weekly operations",
      startsAt: "2027-01-05T09:00:00.000Z",
      durationMinutes: 30,
      organizerStaffId: ORGANIZER,
      participantStaffIds: [ATTENDEE],
    },
    organizer,
    { id: id(100), workspaceId: "ws", now }
  ),
  ...overrides,
});
const item = { title: "Rota gaps", ownerStaffId: null, notes: null, link: null };
const code = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    return error instanceof TeamMeetingsRuleViolation ? error.code : `unexpected: ${error}`;
  }
  return "no error";
};

describe("meeting rules", () => {
  it("always lists the organizer first among the participants", () => {
    const created = meeting();
    expect(created.participantStaffIds).toEqual([ORGANIZER, ATTENDEE]);
    expect(created.version).toBe(1);
    expect(created.previousMeetingId).toBeNull();
  });

  it("lets only a manager create a meeting for another organizer", () => {
    const input = {
      title: "Handover",
      startsAt: now,
      durationMinutes: null,
      organizerStaffId: ORGANIZER,
      participantStaffIds: [],
    };
    const seed = { id: id(101), workspaceId: "ws", now };
    expect(code(() => createMeeting(input, attendee, seed))).toBe("ORGANIZER_REQUIRED");
    expect(createMeeting(input, manager, seed).organizerStaffId).toBe(ORGANIZER);
  });

  it("lets only a manager name another organizer afterwards", () => {
    const created = meeting();
    const input = {
      title: "Renamed",
      startsAt: now,
      durationMinutes: null,
      organizerStaffId: ATTENDEE,
      participantStaffIds: [ORGANIZER, ATTENDEE],
    };
    expect(code(() => updateMeeting(created, input, organizer, later))).toBe("ORGANIZER_REQUIRED");
    expect(updateMeeting(created, input, manager, later).participantStaffIds).toEqual([
      ATTENDEE,
      ORGANIZER,
    ]);
    const own = { ...input, organizerStaffId: ORGANIZER };
    expect(updateMeeting(created, own, organizer, later).title).toBe("Renamed");
  });

  it("limits reading to participants and managers", () => {
    const created = meeting();
    expect(canReadMeeting(created, organizer)).toBe(true);
    expect(canReadMeeting(created, attendee)).toBe(true);
    expect(canReadMeeting(created, manager)).toBe(true);
    expect(canReadMeeting(created, colleague)).toBe(false);
    expect(canReadMeeting(created, { userId: "u", staffId: null, canManage: false })).toBe(false);
  });

  it("puts the organizer's items on the agenda and a participant's as suggestions", () => {
    const byOrganizer = addAgendaItem(meeting(), item, organizer, { id: id(10), now: later });
    expect(byOrganizer.agenda[0]).toMatchObject({ state: "ACCEPTED", done: false });
    expect(byOrganizer.version).toBe(2);
    const byAttendee = addAgendaItem(byOrganizer, item, attendee, { id: id(11), now: later });
    expect(byAttendee.agenda[1]).toMatchObject({ state: "PROPOSED", addedByStaffId: ATTENDEE });
    expect(code(() => addAgendaItem(meeting(), item, colleague, { id: id(12), now }))).toBe(
      "NOT_ALLOWED"
    );
  });

  it("lets a participant change only their own suggestion, until it is accepted", () => {
    let current = addAgendaItem(meeting(), item, organizer, { id: id(10), now });
    current = addAgendaItem(current, item, attendee, { id: id(11), now });
    const [accepted, proposed] = current.agenda;
    expect(canEditAgendaItem(current, accepted, attendee)).toBe(false);
    expect(canEditAgendaItem(current, proposed, attendee)).toBe(true);
    const edit = { ...item, title: "Rota gaps next week", done: false };
    expect(code(() => updateAgendaItem(current, id(10), edit, attendee, later))).toBe(
      "NOT_ALLOWED"
    );
    expect(updateAgendaItem(current, id(11), edit, attendee, later).agenda[1].title).toBe(
      "Rota gaps next week"
    );
    const afterAccept = acceptAgendaItem(current, id(11), organizer, later);
    expect(code(() => updateAgendaItem(afterAccept, id(11), edit, attendee, later))).toBe(
      "NOT_ALLOWED"
    );
    expect(code(() => acceptAgendaItem(afterAccept, id(11), organizer, later))).toBe(
      "AGENDA_ITEM_ALREADY_ACCEPTED"
    );
    expect(code(() => acceptAgendaItem(current, id(11), attendee, later))).toBe("NOT_ALLOWED");
  });

  it("requires the owner of an item to attend and a finished item to be accepted", () => {
    const current = addAgendaItem(meeting(), item, attendee, { id: id(11), now });
    expect(
      code(() =>
        addAgendaItem(meeting(), { ...item, ownerStaffId: COLLEAGUE }, organizer, {
          id: id(12),
          now,
        })
      )
    ).toBe("OWNER_NOT_PARTICIPANT");
    expect(
      code(() => updateAgendaItem(current, id(11), { ...item, done: true }, organizer, later))
    ).toBe("AGENDA_ITEM_NOT_ACCEPTED");
    expect(
      code(() => updateAgendaItem(current, id(99), { ...item, done: false }, organizer, later))
    ).toBe("AGENDA_ITEM_NOT_FOUND");
  });

  it("spends no version when nothing changed", () => {
    const current = addAgendaItem(meeting(), item, organizer, { id: id(10), now });
    expect(updateAgendaItem(current, id(10), { ...item, done: false }, organizer, later)).toBe(
      current
    );
    expect(reorderAgenda(current, [id(10)], organizer, later)).toBe(current);
    const { title, startsAt, durationMinutes, organizerStaffId } = current;
    expect(
      updateMeeting(
        current,
        { title, startsAt, durationMinutes, organizerStaffId, participantStaffIds: [ATTENDEE] },
        organizer,
        later
      )
    ).toBe(current);
  });

  it("reorders only with the complete current set of items", () => {
    let current = addAgendaItem(meeting(), item, organizer, { id: id(10), now });
    current = addAgendaItem(current, item, organizer, { id: id(11), now });
    expect(
      reorderAgenda(current, [id(11), id(10)], organizer, later).agenda.map((i) => i.id)
    ).toEqual([id(11), id(10)]);
    expect(code(() => reorderAgenda(current, [id(11)], organizer, later))).toBe(
      "AGENDA_ORDER_MISMATCH"
    );
    expect(code(() => reorderAgenda(current, [id(11), id(11)], organizer, later))).toBe(
      "AGENDA_ORDER_MISMATCH"
    );
    expect(code(() => reorderAgenda(current, [id(11), id(10)], attendee, later))).toBe(
      "NOT_ALLOWED"
    );
  });

  it("removes an item for its editors only", () => {
    const current = addAgendaItem(meeting(), item, organizer, { id: id(10), now });
    expect(code(() => removeAgendaItem(current, id(10), attendee, later))).toBe("NOT_ALLOWED");
    expect(removeAgendaItem(current, id(10), organizer, later).agenda).toEqual([]);
  });

  it("clears the owner of items led by someone who no longer attends", () => {
    const current = addAgendaItem(meeting(), { ...item, ownerStaffId: ATTENDEE }, organizer, {
      id: id(10),
      now,
    });
    const next = updateMeeting(
      current,
      {
        title: current.title,
        startsAt: current.startsAt,
        durationMinutes: current.durationMinutes,
        organizerStaffId: ORGANIZER,
        participantStaffIds: [COLLEAGUE],
      },
      organizer,
      later
    );
    expect(next.participantStaffIds).toEqual([ORGANIZER, COLLEAGUE]);
    expect(next.agenda[0].ownerStaffId).toBeNull();
    expect(code(() => updateMeeting(current, { ...current, title: "x" }, attendee, later))).toBe(
      "NOT_ALLOWED"
    );
  });

  it("copies the participants and the unfinished items into the next meeting", () => {
    let current = addAgendaItem(meeting(), { ...item, title: "Done topic" }, organizer, {
      id: id(10),
      now,
    });
    current = addAgendaItem(current, { ...item, title: "Open topic" }, organizer, {
      id: id(11),
      now,
    });
    current = addAgendaItem(current, { ...item, title: "Suggestion" }, attendee, {
      id: id(12),
      now,
    });
    current = updateAgendaItem(
      current,
      id(10),
      { ...item, title: "Done topic", done: true },
      organizer,
      later
    );
    let next = 20;
    const copy = copyMeeting(current, { startsAt: "2027-01-12T09:00:00.000Z" }, organizer, {
      id: id(200),
      now: later,
      newItemId: () => id(next++),
      activeStaffIds: new Set([ORGANIZER, ATTENDEE]),
    });
    expect(copy).toMatchObject({
      id: id(200),
      version: 1,
      title: "Weekly operations",
      startsAt: "2027-01-12T09:00:00.000Z",
      participantStaffIds: [ORGANIZER, ATTENDEE],
      previousMeetingId: current.id,
    });
    expect(
      copy.agenda.map(({ id: itemId, title, state, done }) => ({ itemId, title, state, done }))
    ).toEqual([
      { itemId: id(20), title: "Open topic", state: "ACCEPTED", done: false },
      { itemId: id(21), title: "Suggestion", state: "PROPOSED", done: false },
    ]);
    expect(
      code(() =>
        copyMeeting(current, { startsAt: now }, attendee, {
          id: id(201),
          now,
          newItemId: () => id(1),
          activeStaffIds: new Set([ORGANIZER, ATTENDEE]),
        })
      )
    ).toBe("NOT_ALLOWED");
  });

  it("leaves people who were archived out of the next meeting", () => {
    const current = addAgendaItem(
      meeting(),
      { ...item, title: "Led by someone who left", ownerStaffId: ATTENDEE },
      organizer,
      { id: id(10), now }
    );
    const copyWith = (actor: MeetingActor, active: string[]) =>
      copyMeeting(current, { startsAt: later }, actor, {
        id: id(200),
        now: later,
        newItemId: () => id(20),
        activeStaffIds: new Set(active),
      });
    const withoutAttendee = copyWith(organizer, [ORGANIZER]);
    expect(withoutAttendee.participantStaffIds).toEqual([ORGANIZER]);
    expect(withoutAttendee.agenda[0]).toMatchObject({
      title: "Led by someone who left",
      ownerStaffId: null,
    });
    // The source keeps them: it records who attended.
    expect(current.participantStaffIds).toEqual([ORGANIZER, ATTENDEE]);

    // A manager who continues a meeting of an archived organizer organizes the next one.
    const taken = copyWith({ userId: "manager", staffId: id(77), canManage: true }, [
      ATTENDEE,
      id(77),
    ]);
    expect(taken.organizerStaffId).toBe(id(77));
    expect(taken.participantStaffIds).toEqual([id(77), ATTENDEE]);
    expect(
      code(() => copyWith({ userId: "manager", staffId: null, canManage: true }, [ATTENDEE]))
    ).toBe("STAFF_UNAVAILABLE");
  });

  it("counts a meeting without a length as one hour when deciding whether it ended", () => {
    const at = (iso: string) => new Date(iso);
    const timed = { startsAt: "2027-01-05T09:00:00.000Z", durationMinutes: 30 };
    expect(hasEnded(timed, at("2027-01-05T09:29:00.000Z"))).toBe(false);
    expect(hasEnded(timed, at("2027-01-05T09:31:00.000Z"))).toBe(true);
    expect(hasEnded({ ...timed, durationMinutes: null }, at("2027-01-05T09:59:00.000Z"))).toBe(
      false
    );
  });
});
