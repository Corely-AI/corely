import { describe, expect, it } from "vitest";
import { TeamMeetingSchema, type TeamMeeting } from "@corely/contracts";
import {
  acceptAgendaItem,
  addAction,
  addAgendaItem,
  canEditDecision,
  closeMeeting,
  copyMeeting,
  correctDecision,
  createMeeting,
  recordDecision,
  removeAgendaItem,
  reorderAgenda,
  requireActionOrigin,
  updateAgendaItem,
  updateDecision,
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
const ITEM = id(10);
const DECISION = id(20);

/** A meeting with one accepted item and one decision recorded by the attendee. */
function meeting(): TeamMeeting {
  let current = createMeeting(
    {
      title: "Weekly operations",
      startsAt: "2027-01-05T09:00:00.000Z",
      durationMinutes: 30,
      organizerStaffId: ORGANIZER,
      participantStaffIds: [ATTENDEE],
    },
    organizer,
    { id: id(100), workspaceId: "ws", now }
  );
  current = addAgendaItem(
    current,
    { title: "Rota gaps", ownerStaffId: null, notes: null, link: null },
    organizer,
    { id: ITEM, now }
  );
  return recordDecision(
    current,
    { agendaItemId: ITEM, text: "Hire one temp for Friday" },
    attendee,
    { id: DECISION, now }
  );
}
const code = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    return error instanceof TeamMeetingsRuleViolation ? error.code : `unexpected: ${error}`;
  }
  return "no error";
};

describe("decisions", () => {
  it("records who decided what and when, against an agenda item", () => {
    const current = meeting();
    expect(current.decisions).toEqual([
      {
        id: DECISION,
        agendaItemId: ITEM,
        text: "Hire one temp for Friday",
        recordedByStaffId: ATTENDEE,
        recordedByUserId: "u-att",
        recordedAt: now,
        updatedAt: now,
        correctsDecisionId: null,
      },
    ]);
    expect(
      code(() =>
        recordDecision(current, { agendaItemId: id(99), text: "x" }, organizer, { id: id(21), now })
      )
    ).toBe("AGENDA_ITEM_NOT_FOUND");
    expect(
      code(() =>
        recordDecision(current, { agendaItemId: ITEM, text: "x" }, colleague, { id: id(21), now })
      )
    ).toBe("NOT_ALLOWED");
  });

  it("lets the recorder, the organizer and managers change a decision while the meeting is open", () => {
    const current = meeting();
    const [decision] = current.decisions;
    expect(canEditDecision(current, decision, attendee)).toBe(true);
    expect(canEditDecision(current, decision, organizer)).toBe(true);
    expect(canEditDecision(current, decision, manager)).toBe(true);
    expect(canEditDecision(current, decision, colleague)).toBe(false);
    const edited = updateDecision(current, DECISION, "Hire two temps", attendee, later);
    expect(edited.decisions[0]).toMatchObject({
      text: "Hire two temps",
      updatedAt: later,
      recordedAt: now,
    });
    expect(edited.version).toBe(current.version + 1);
    expect(updateDecision(current, DECISION, "Hire one temp for Friday", attendee, later)).toBe(
      current
    );
    expect(code(() => updateDecision(current, id(99), "x", organizer, later))).toBe(
      "DECISION_NOT_FOUND"
    );
    expect(
      code(() => correctDecision(current, DECISION, "x", organizer, { id: id(21), now }))
    ).toBe("MEETING_NOT_CLOSED");
  });

  it("only the organizer or a manager closes a meeting, once", () => {
    const current = meeting();
    expect(code(() => closeMeeting(current, attendee, later))).toBe("NOT_ALLOWED");
    const closed = closeMeeting(current, organizer, later);
    expect(closed).toMatchObject({
      status: "CLOSED",
      closedAt: later,
      version: current.version + 1,
    });
    expect(code(() => closeMeeting(closed, manager, later))).toBe("MEETING_CLOSED");
  });

  it("makes a closed meeting immutable for everyone, managers included", () => {
    const closed = closeMeeting(meeting(), organizer, later);
    const item = { title: "Late topic", ownerStaffId: null, notes: null, link: null };
    const details = {
      title: "Renamed",
      startsAt: closed.startsAt,
      durationMinutes: closed.durationMinutes,
      organizerStaffId: ORGANIZER,
      participantStaffIds: [ATTENDEE],
    };
    for (const actor of [organizer, manager]) {
      expect(code(() => updateMeeting(closed, details, actor, later))).toBe("MEETING_CLOSED");
      expect(code(() => addAgendaItem(closed, item, actor, { id: id(11), now: later }))).toBe(
        "MEETING_CLOSED"
      );
      expect(
        code(() => updateAgendaItem(closed, ITEM, { ...item, done: true }, actor, later))
      ).toBe("MEETING_CLOSED");
      expect(code(() => acceptAgendaItem(closed, ITEM, actor, later))).toBe("MEETING_CLOSED");
      expect(code(() => removeAgendaItem(closed, ITEM, actor, later))).toBe("MEETING_CLOSED");
      expect(code(() => reorderAgenda(closed, [ITEM], actor, later))).toBe("MEETING_CLOSED");
      expect(code(() => updateDecision(closed, DECISION, "Rewritten", actor, later))).toBe(
        "MEETING_CLOSED"
      );
      expect(
        code(() =>
          recordDecision(closed, { agendaItemId: ITEM, text: "New" }, actor, {
            id: id(22),
            now: later,
          })
        )
      ).toBe("MEETING_CLOSED");
      expect(canEditDecision(closed, closed.decisions[0], actor)).toBe(false);
    }
  });

  it("corrects a closed meeting by adding an entry that refers to the original", () => {
    const closed = closeMeeting(meeting(), organizer, later);
    const corrected = correctDecision(closed, DECISION, "Two temps, not one", attendee, {
      id: id(23),
      now: later,
    });
    expect(corrected.decisions).toHaveLength(2);
    expect(corrected.decisions[0]).toEqual(closed.decisions[0]);
    expect(corrected.decisions[1]).toMatchObject({
      id: id(23),
      agendaItemId: ITEM,
      text: "Two temps, not one",
      correctsDecisionId: DECISION,
      recordedByStaffId: ATTENDEE,
    });
    // A correction can itself be corrected; nothing is ever rewritten.
    const again = correctDecision(corrected, id(23), "Three", organizer, {
      id: id(24),
      now: later,
    });
    expect(again.decisions.map((entry) => entry.correctsDecisionId)).toEqual([
      null,
      DECISION,
      id(23),
    ]);
    // An entry has one correction at most, so the last one is what holds.
    for (const correctedId of [DECISION, id(23)]) {
      expect(
        code(() => correctDecision(again, correctedId, "Four", attendee, { id: id(25), now }))
      ).toBe("DECISION_ALREADY_CORRECTED");
    }
    expect(code(() => correctDecision(closed, id(99), "x", organizer, { id: id(25), now }))).toBe(
      "DECISION_NOT_FOUND"
    );
    expect(code(() => correctDecision(closed, DECISION, "x", colleague, { id: id(25), now }))).toBe(
      "NOT_ALLOWED"
    );
  });

  it("records nothing about a suggestion before it is accepted", () => {
    const suggested = addAgendaItem(
      meeting(),
      { title: "Suggested", ownerStaffId: null, notes: null, link: null },
      attendee,
      { id: id(11), now }
    );
    const origin = { agendaItemId: id(11), decisionId: null };
    expect(
      code(() =>
        recordDecision(suggested, { agendaItemId: id(11), text: "x" }, attendee, {
          id: id(22),
          now,
        })
      )
    ).toBe("AGENDA_ITEM_NOT_ACCEPTED");
    expect(code(() => requireActionOrigin(suggested, origin))).toBe("AGENDA_ITEM_NOT_ACCEPTED");
    const accepted = acceptAgendaItem(suggested, id(11), organizer, now);
    expect(code(() => requireActionOrigin(accepted, origin))).toBe("no error");
  });

  it("links a task to an agenda item or a decision of the meeting, once", () => {
    const current = meeting();
    const fromItem = addAction(
      current,
      { taskId: id(50), agendaItemId: ITEM, decisionId: null },
      attendee,
      {
        id: id(30),
        now: later,
      }
    );
    expect(fromItem.actions).toEqual([
      {
        id: id(30),
        taskId: id(50),
        agendaItemId: ITEM,
        decisionId: null,
        createdByStaffId: ATTENDEE,
        createdByUserId: "u-att",
        createdAt: later,
      },
    ]);
    const closed = closeMeeting(fromItem, organizer, later);
    const fromDecision = addAction(
      closed,
      { taskId: id(51), agendaItemId: null, decisionId: DECISION },
      organizer,
      {
        id: id(31),
        now: later,
      }
    );
    expect(fromDecision.actions).toHaveLength(2);
    expect(
      code(() =>
        addAction(fromItem, { taskId: id(50), agendaItemId: ITEM, decisionId: null }, organizer, {
          id: id(32),
          now,
        })
      )
    ).toBe("ACTION_ALREADY_LINKED");
    expect(
      code(() =>
        addAction(current, { taskId: id(52), agendaItemId: id(99), decisionId: null }, organizer, {
          id: id(32),
          now,
        })
      )
    ).toBe("ACTION_ORIGIN_NOT_FOUND");
    expect(
      code(() =>
        addAction(current, { taskId: id(52), agendaItemId: null, decisionId: id(99) }, organizer, {
          id: id(32),
          now,
        })
      )
    ).toBe("ACTION_ORIGIN_NOT_FOUND");
    expect(
      code(() =>
        addAction(current, { taskId: id(52), agendaItemId: ITEM, decisionId: null }, colleague, {
          id: id(32),
          now,
        })
      )
    ).toBe("NOT_ALLOWED");
  });

  it("keeps an agenda item that has decisions or follow-up tasks", () => {
    expect(code(() => removeAgendaItem(meeting(), ITEM, organizer, later))).toBe(
      "AGENDA_ITEM_HAS_RECORDS"
    );
  });

  it("starts the next meeting open and without the earlier decisions and tasks", () => {
    const source = closeMeeting(
      addAction(meeting(), { taskId: id(50), agendaItemId: ITEM, decisionId: null }, organizer, {
        id: id(30),
        now,
      }),
      organizer,
      later
    );
    const next = copyMeeting(source, { startsAt: "2027-01-12T09:00:00.000Z" }, organizer, {
      id: id(200),
      now: later,
      newItemId: () => id(40),
      activeStaffIds: new Set([ORGANIZER, ATTENDEE]),
    });
    expect(next).toMatchObject({ status: "OPEN", closedAt: null, decisions: [], actions: [] });
    expect(next.agenda).toHaveLength(1);
  });

  it("reads a record stored before decisions existed as an open meeting with none", () => {
    const { status: _s, closedAt: _c, decisions: _d, actions: _a, ...stored } = meeting();
    expect(TeamMeetingSchema.parse(stored)).toMatchObject({
      status: "OPEN",
      closedAt: null,
      decisions: [],
      actions: [],
    });
  });
});
