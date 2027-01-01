import { describe, expect, it } from "vitest";
import {
  programmeSessionStart,
  statusAfterDebrief,
  statusAfterSession,
} from "./coaching-programme";

const weekly = { sessionCount: 52, intervalWeeks: 1, timezone: "Europe/Berlin" };
const session = (
  id: string,
  status: "scheduled" | "completed" | "cancelled",
  debrief = false,
  heldOn = 1
) => ({
  id,
  status,
  startAt: new Date(2027, 0, heldOn),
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

  it("stays open while sessions are cancelled or not scheduled", () => {
    const sessions = [session("a", "completed"), session("b", "completed", false, 8)];
    const withCancelled = [...sessions, session("c", "cancelled", false, 15)];
    expect(statusAfterSession({ sessionCount: 3 }, sessions, true)).toBe("confirmed");
    expect(statusAfterSession({ sessionCount: 3 }, withCancelled, true)).toBe("confirmed");
    expect(statusAfterSession({ sessionCount: 2 }, sessions, true)).toBe("debrief_pending");
    expect(statusAfterSession({ sessionCount: 2 }, sessions, false)).toBe("completed");
    expect(statusAfterSession(undefined, [], true)).toBe("debrief_pending");
    expect(statusAfterSession(undefined, [], false)).toBe("completed");
  });

  it("needs no further debrief when the one of the session held last was submitted", () => {
    const held = [session("a", "completed"), session("b", "completed", true, 8)];
    expect(statusAfterSession({ sessionCount: 2 }, held, true)).toBe("completed");
  });

  it("completes the engagement with the debrief of the session held last", () => {
    // Session "a" was moved and took place after "b".
    const all = [session("a", "completed", false, 20), session("b", "completed", false, 10)];
    expect(statusAfterDebrief("debrief_pending", { sessionCount: 2 }, all, "b")).toBe(
      "debrief_pending"
    );
    // The skipped debrief of "b" does not keep the programme open.
    expect(statusAfterDebrief("debrief_pending", { sessionCount: 2 }, all, "a")).toBe("completed");
    expect(statusAfterDebrief("confirmed", { sessionCount: 3 }, all, "a")).toBe("confirmed");
    expect(statusAfterDebrief("debrief_pending", undefined, [], "a")).toBe("completed");
  });
});
