import { describe, expect, it } from "vitest";
import { isActivityToday, isInactiveSince, isPastActivityDeadline } from "./follow-up-time";

describe("Deal follow-up time", () => {
  const now = new Date(2026, 11, 22, 23, 45);

  it("uses the same local calendar day even before midnight", () => {
    expect(isActivityToday(new Date(2026, 11, 22, 23, 59), now)).toBe(true);
    expect(isActivityToday(new Date(2026, 11, 23, 0), now)).toBe(false);
  });

  it("identifies elapsed due times and applies the CRM inactivity threshold", () => {
    expect(isPastActivityDeadline(new Date(now.getTime() - 1), now)).toBe(true);
    expect(isPastActivityDeadline(now, now)).toBe(false);
    const boundary = now.getTime() - 10 * 24 * 60 * 60 * 1000;
    expect(isInactiveSince(new Date(boundary), now)).toBe(false);
    expect(isInactiveSince(new Date(boundary - 1), now)).toBe(true);
  });
});
