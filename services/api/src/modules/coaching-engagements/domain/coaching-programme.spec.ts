import { describe, expect, it } from "vitest";
import {
  hasRemainingProgrammeSessions,
  programmeSessionStart,
  statusAfterDebrief,
} from "./coaching-programme";

const weekly = { sessionCount: 52, intervalWeeks: 1, timezone: "Europe/Berlin" };
const session = (id: string, status: "scheduled" | "completed" | "cancelled", debrief = false) => ({
  id,
  status,
  debriefSubmittedAt: debrief ? new Date() : null,
});

describe("coaching programme", () => {
  it("keeps the local hour when the clocks change", () => {
    const first = new Date("2027-03-22T09:00:00.000Z"); // 10:00 CET
    expect(programmeSessionStart(first, 1, weekly)).toEqual(first);
    expect(programmeSessionStart(first, 2, weekly)).toEqual(new Date("2027-03-29T08:00:00.000Z"));
    expect(programmeSessionStart(first, 32, weekly)).toEqual(new Date("2027-10-25T08:00:00.000Z"));
    expect(programmeSessionStart(first, 33, weekly)).toEqual(new Date("2027-11-01T09:00:00.000Z"));
  });

  it("keeps the local date when the UTC date differs", () => {
    const first = new Date("2027-01-04T23:30:00.000Z"); // Tuesday 08:30 in Tokyo
    expect(
      programmeSessionStart(first, 3, { sessionCount: 4, intervalWeeks: 2, timezone: "Asia/Tokyo" })
    ).toEqual(new Date("2027-02-01T23:30:00.000Z"));
  });

  it("counts cancelled and unscheduled sessions as remaining", () => {
    const sessions = [session("a", "completed"), session("b", "scheduled")];
    expect(hasRemainingProgrammeSessions({ sessionCount: 3 }, sessions, "b")).toBe(true);
    expect(hasRemainingProgrammeSessions({ sessionCount: 2 }, sessions, "b")).toBe(false);
    expect(
      hasRemainingProgrammeSessions(
        { sessionCount: 3 },
        [...sessions, session("c", "cancelled")],
        "b"
      )
    ).toBe(true);
    expect(hasRemainingProgrammeSessions(undefined, sessions, "a")).toBe(false);
  });

  it("completes the engagement with the last outstanding debrief", () => {
    const all = [session("a", "completed"), session("b", "completed", true)];
    expect(statusAfterDebrief("debrief_pending", { sessionCount: 2 }, all, "a")).toBe("completed");
    expect(statusAfterDebrief("debrief_pending", { sessionCount: 2 }, all, "b")).toBe(
      "debrief_pending"
    );
    expect(statusAfterDebrief("confirmed", { sessionCount: 3 }, all, "a")).toBe("confirmed");
    expect(statusAfterDebrief("debrief_pending", undefined, [], "a")).toBe("completed");
  });
});
