import { describe, expect, it } from "vitest";
import { TeamMeetingSchema, type TeamMeeting } from "@corely/contracts";
import { searchDecisions } from "../domain/decision-search";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ANNA, BEN, CARA] = [id(1), id(2), id(3)];

function meeting(
  n: number,
  startsAt: string,
  participants: string[],
  decisions: Array<{ n: number; text: string; corrects?: number }>,
  title = "Weekly operations"
): TeamMeeting {
  return TeamMeetingSchema.parse({
    id: id(100 + n),
    workspaceId: "ws",
    version: 1,
    title,
    startsAt,
    durationMinutes: 30,
    organizerStaffId: participants[0],
    participantStaffIds: participants,
    agenda: [
      {
        id: id(200 + n),
        title: "Rota gaps",
        ownerStaffId: null,
        notes: null,
        link: null,
        state: "ACCEPTED",
        done: false,
        addedByStaffId: participants[0],
        createdAt: startsAt,
      },
    ],
    previousMeetingId: null,
    createdByUserId: "u",
    createdAt: startsAt,
    updatedAt: startsAt,
    decisions: decisions.map((decision) => ({
      id: id(300 + decision.n),
      agendaItemId: id(200 + n),
      text: decision.text,
      recordedByStaffId: participants[0],
      recordedByUserId: "u",
      recordedAt: startsAt,
      updatedAt: startsAt,
      correctsDecisionId: decision.corrects ? id(300 + decision.corrects) : null,
    })),
  });
}

const january = meeting(
  1,
  "2027-01-05T09:00:00.000Z",
  [ANNA, BEN],
  [
    { n: 1, text: "Hire one temp for Friday" },
    { n: 2, text: "Hire two temps for Friday", corrects: 1 },
  ]
);
const february = meeting(
  2,
  "2027-02-02T09:00:00.000Z",
  [ANNA, CARA],
  [{ n: 3, text: "Order new uniforms" }],
  "Supplier review"
);
const empty = meeting(3, "2027-03-02T09:00:00.000Z", [ANNA], []);
const all = [january, february, empty];
const ids = (filter: Parameters<typeof searchDecisions>[1]) =>
  searchDecisions(all, { q: "", ...filter }).map((match) => match.decisionId);

describe("decision search", () => {
  it("lists every decision, newest meeting first, with its meeting and agenda item", () => {
    const matches = searchDecisions(all, { q: "" });
    expect(matches.map((match) => match.decisionId)).toEqual([id(303), id(302), id(301)]);
    expect(matches[0]).toMatchObject({
      meetingId: february.id,
      meetingTitle: "Supplier review",
      meetingStartsAt: "2027-02-02T09:00:00.000Z",
      meetingStatus: "OPEN",
      agendaItemTitle: "Rota gaps",
      text: "Order new uniforms",
      recordedByStaffId: ANNA,
    });
  });

  it("keeps the recording order for decisions recorded at the same instant", () => {
    const sameInstant = meeting(
      9,
      "2027-04-06T08:00:00.000Z",
      [ANNA],
      [
        { n: 93, text: "First" },
        { n: 91, text: "Second" },
        { n: 92, text: "Third" },
      ]
    );
    expect(searchDecisions([sameInstant], {}).map((hit) => hit.text)).toEqual([
      "Third",
      "Second",
      "First",
    ]);
  });

  it("matches every word, in the decision, its agenda item or the meeting title", () => {
    expect(ids({ q: "TEMP friday" })).toEqual([id(302), id(301)]);
    expect(ids({ q: "two temps" })).toEqual([id(302)]);
    expect(ids({ q: "supplier" })).toEqual([id(303)]);
    expect(ids({ q: "rota uniforms" })).toEqual([id(303)]);
    expect(ids({ q: "uniforms temp" })).toEqual([]);
  });

  it("limits to meetings that start inside the range, end excluded", () => {
    expect(ids({ from: "2027-02-01T00:00:00.000Z" })).toEqual([id(303)]);
    expect(ids({ to: "2027-02-02T09:00:00.000Z" })).toEqual([id(302), id(301)]);
    expect(ids({ from: "2027-01-05T09:00:00.000Z", to: "2027-01-05T09:00:00.001Z" })).toEqual([
      id(302),
      id(301),
    ]);
    expect(ids({ from: "2027-04-01T00:00:00.000Z" })).toEqual([]);
  });

  it("limits to meetings a given staff member took part in", () => {
    expect(ids({ participantStaffId: BEN })).toEqual([id(302), id(301)]);
    expect(ids({ participantStaffId: CARA })).toEqual([id(303)]);
    expect(ids({ participantStaffId: id(9) })).toEqual([]);
    expect(ids({ participantStaffId: ANNA, q: "uniforms" })).toEqual([id(303)]);
  });

  it("shows a corrected entry and its correction pointing at each other", () => {
    const [correction, original] = searchDecisions([january], { q: "" });
    expect(correction).toMatchObject({ correctsDecisionId: id(301), correctedByDecisionId: null });
    expect(original).toMatchObject({ correctsDecisionId: null, correctedByDecisionId: id(302) });
  });

  it("marks every entry of a thread but the last as corrected", () => {
    const [original, correction] = january.decisions.filter((entry) =>
      [id(301), id(302)].includes(entry.id)
    );
    // Written before an entry could have only one correction.
    const later = { ...correction, id: id(309), text: "Corrected again" };
    const found = searchDecisions([{ ...january, decisions: [original, correction, later] }], {
      q: "",
    });
    expect(
      Object.fromEntries(found.map((match) => [match.decisionId, match.correctedByDecisionId]))
    ).toEqual({ [id(301)]: id(302), [id(302)]: id(309), [id(309)]: null });
  });

  it("returns nothing beyond what is recorded: no score, count or ranking per person", () => {
    const [match] = searchDecisions([february], { q: "" });
    expect(Object.keys(match).sort()).toEqual([
      "agendaItemId",
      "agendaItemTitle",
      "correctedByDecisionId",
      "correctsDecisionId",
      "decisionId",
      "meetingId",
      "meetingStartsAt",
      "meetingStatus",
      "meetingTitle",
      "recordedAt",
      "recordedByStaffId",
      "text",
    ]);
  });
});
