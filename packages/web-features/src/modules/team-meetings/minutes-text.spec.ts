import { describe, expect, it } from "vitest";
import { composeMinutesText, formatMinutesInstant } from "./minutes-text";
import {
  action,
  actionList,
  agendaItem,
  closedMeeting,
  correction,
  correctionId,
  decision,
  decisionId,
  hiringItemId,
  mira,
  otherTaskId,
} from "./team-meetings-fixtures";
import { teamMeetingsCopy } from "./team-meetings-copy";

const secondActionId = "2e1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const thirdActionId = "3e1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const secondCorrectionId = "4d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

/** A closed meeting whose one decision was corrected, with three tasks in Tasks. */
const meeting = () => closedMeeting({ decisions: [decision({ canEdit: false }), correction()] });
const tasks = () =>
  actionList({
    items: [
      action(),
      // Belongs to the correction, so to the agenda item the decision is about.
      action({
        id: secondActionId,
        agendaItemId: null,
        decisionId: correctionId,
        task: {
          availability: "available",
          taskId: otherTaskId,
          title: "Order desks",
          status: "COMPLETED",
          owner: mira,
          dueAt: null,
        },
      }),
      // The sender cannot see this one in Tasks.
      action({ id: thirdActionId, task: { availability: "unavailable" } }),
    ],
  });
const compose = (
  locale: string,
  overrides: Partial<Parameters<typeof composeMinutesText>[0]> = {}
) =>
  composeMinutesText({
    t: teamMeetingsCopy(locale),
    locale,
    meeting: meeting(),
    actions: tasks(),
    timeZone: "UTC",
    ...overrides,
  });
const at = (value: string, locale: string) => formatMinutesInstant(value, locale, "UTC");

describe("composeMinutesText", () => {
  it("puts the record together in English with the time zone written out", () => {
    expect(at("2027-02-01T09:00:00.000Z", "en")).toMatch(/2027.*UTC/);
    expect(compose("en").split("\n")).toEqual([
      "Minutes: Weekly sync",
      `Date: ${at("2027-02-01T09:00:00.000Z", "en")}`,
      "Organizer: Lena",
      "Participants: Lena, Ben, Mira",
      "",
      "1. Budget review",
      `- Decision (corrected on ${at("2027-02-02T08:00:00.000Z", "en")}): Two temps, not one`,
      "  Earlier wording, no longer valid: Hire one temp for Friday",
      `- Follow-up task: Book the temp · Assigned to Ben · Due ${at("2027-02-05T16:00:00.000Z", "en")} · Open`,
      "- Follow-up task: Order desks · Assigned to Mira · No due date · Done",
      "",
      "2. Hiring update",
      "- No decision or follow-up task recorded.",
    ]);
  });

  it("writes the same record in German", () => {
    expect(compose("de").split("\n")).toEqual([
      "Protokoll: Weekly sync",
      `Datum: ${at("2027-02-01T09:00:00.000Z", "de")}`,
      "Organisation: Lena",
      "Teilnehmende: Lena, Ben, Mira",
      "",
      "1. Budget review",
      `- Beschluss (korrigiert am ${at("2027-02-02T08:00:00.000Z", "de")}): Two temps, not one`,
      "  Frühere Fassung, nicht mehr gültig: Hire one temp for Friday",
      `- Folgeaufgabe: Book the temp · Verantwortlich: Ben · Fällig am ${at("2027-02-05T16:00:00.000Z", "de")} · Offen`,
      "- Folgeaufgabe: Order desks · Verantwortlich: Mira · Keine Fälligkeit · Erledigt",
      "",
      "2. Hiring update",
      "- Kein Beschluss und keine Folgeaufgabe festgehalten.",
    ]);
  });

  it("writes the same record in Vietnamese", () => {
    expect(compose("vi").split("\n")).toEqual([
      "Biên bản: Weekly sync",
      `Thời gian: ${at("2027-02-01T09:00:00.000Z", "vi")}`,
      "Người tổ chức: Lena",
      "Người tham gia: Lena, Ben, Mira",
      "",
      "1. Budget review",
      `- Quyết định (đã đính chính lúc ${at("2027-02-02T08:00:00.000Z", "vi")}): Two temps, not one`,
      "  Nội dung trước đây, không còn hiệu lực: Hire one temp for Friday",
      `- Công việc theo dõi: Book the temp · Người phụ trách: Ben · Hạn: ${at("2027-02-05T16:00:00.000Z", "vi")} · Đang mở`,
      "- Công việc theo dõi: Order desks · Người phụ trách: Mira · Không có hạn · Xong",
      "",
      "2. Hiring update",
      "- Không có quyết định hay công việc theo dõi nào được ghi.",
    ]);
  });

  it("never gives a corrected wording as the decision, however often it was corrected", () => {
    const text = compose("en", {
      meeting: closedMeeting({
        decisions: [
          decision({ canEdit: false }),
          correction(),
          correction({
            id: secondCorrectionId,
            text: "Three temps",
            correctsDecisionId: correctionId,
            recordedAt: "2027-02-03T08:00:00.000Z",
          }),
        ],
      }),
      actions: actionList(),
    });
    const lines = text.split("\n");
    expect(lines.filter((line) => line.startsWith("- Decision"))).toEqual([
      `- Decision (corrected on ${at("2027-02-03T08:00:00.000Z", "en")}): Three temps`,
    ]);
    expect(lines.filter((line) => line.includes("no longer valid"))).toEqual([
      "  Earlier wording, no longer valid: Hire one temp for Friday",
      "  Earlier wording, no longer valid: Two temps, not one",
    ]);
  });

  it("gives an uncorrected decision as it was recorded and keeps a long text together", () => {
    const text = compose("en", {
      meeting: closedMeeting({
        decisions: [decision({ canEdit: false, text: "Hire one temp\n\nfor Friday only" })],
      }),
      actions: actionList(),
    });
    expect(text).toContain("- Decision: Hire one temp\n  for Friday only\n");
    expect(text).not.toContain("corrected");
  });

  it("leaves out tasks the sender cannot see, and every task when Tasks did not answer", () => {
    const hidden = actionList({
      items: [action({ id: thirdActionId, task: { availability: "unavailable" } })],
    });
    expect(compose("en", { actions: hidden })).not.toContain("Follow-up task:");
    const withoutTasks = compose("en", { actions: undefined });
    expect(withoutTasks).not.toContain("Follow-up task:");
    expect(withoutTasks).toContain("Two temps, not one");
  });

  it("does not claim that an item has no follow-up when its tasks are not visible", () => {
    const empty = closedMeeting({ decisions: [] });
    const hidden = actionList({
      items: [action({ id: thirdActionId, task: { availability: "unavailable" } })],
    });
    const lines = (actions: Parameters<typeof composeMinutesText>[0]["actions"]) =>
      compose("en", { meeting: empty, actions })
        .split("\n")
        .filter((line) => line.startsWith("- No decision"));
    const count = lines(actionList({ items: [] })).length;
    const [none, unknown] = [
      "- No decision or follow-up task recorded.",
      "- No decision recorded.",
    ];
    expect(count).toBeGreaterThan(1);
    expect(lines(actionList({ items: [] }))).toEqual(Array(count).fill(none));
    // One item has a task this person cannot see; the others really have none.
    expect(lines(hidden).filter((line) => line === unknown)).toHaveLength(1);
    expect(lines(hidden).filter((line) => line === none)).toHaveLength(count - 1);
    expect(lines(undefined)).toEqual(Array(count).fill(unknown));
  });

  it("lists only accepted agenda items and names a former staff member neutrally", () => {
    const text = compose("en", {
      meeting: closedMeeting({
        organizer: { ...mira, displayName: "" },
        agenda: [
          agendaItem({ id: hiringItemId, title: "Hiring update" }),
          agendaItem({ title: "Never accepted", state: "PROPOSED" }),
        ],
        decisions: [],
      }),
      actions: actionList(),
    });
    expect(text).toContain("Organizer: Former staff member");
    expect(text).toContain("1. Hiring update");
    expect(text).not.toContain("Never accepted");
  });

  it("keeps a task whose agenda item is not in the loaded record under its own heading", () => {
    const text = compose("en", {
      meeting: closedMeeting({ agenda: [agendaItem({ id: hiringItemId })], decisions: [] }),
      actions: actionList({ items: [action({ agendaItemId: null, decisionId })] }),
    });
    expect(text).toMatch(/Further follow-up tasks:\n- Follow-up task: Book the temp/);
  });
});
