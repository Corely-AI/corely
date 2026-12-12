import { describe, expect, it } from "vitest";
import {
  addCivilDays,
  civilDayCount,
  civilWeekday,
  deriveShiftInterval,
  eachCivilDate,
  intervalsOverlap,
  zonedInstant,
} from "../domain/shift-interval";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";

const berlin = "Europe/Berlin";
const iso = (value: number | null) => (value === null ? null : new Date(value).toISOString());
const violation = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof ShiftsRuleViolation ? error.code : "other";
  }
  return "none";
};

describe("civil time in a roster timezone", () => {
  it("converts ordinary local times using the zone's offset", () => {
    expect(iso(zonedInstant("2026-01-15", "09:00", berlin))).toBe("2026-01-15T08:00:00.000Z");
    expect(iso(zonedInstant("2026-07-15", "09:00", berlin))).toBe("2026-07-15T07:00:00.000Z");
    expect(iso(zonedInstant("2026-07-15", "09:00", "Asia/Ho_Chi_Minh"))).toBe(
      "2026-07-15T02:00:00.000Z"
    );
  });

  it("rejects nonexistent local times inside the spring-forward gap", () => {
    expect(zonedInstant("2026-03-29", "02:30", berlin)).toBeNull();
    expect(iso(zonedInstant("2026-03-29", "03:00", berlin))).toBe("2026-03-29T01:00:00.000Z");
    expect(iso(zonedInstant("2026-03-29", "01:59", berlin))).toBe("2026-03-29T00:59:00.000Z");
  });

  it("chooses the first occurrence of an ambiguous fall-back time", () => {
    // 02:30 happens at 00:30Z (CEST) and again at 01:30Z (CET); the earlier instant wins.
    expect(iso(zonedInstant("2026-10-25", "02:30", berlin))).toBe("2026-10-25T00:30:00.000Z");
  });

  it("walks civil calendar days without timezone drift", () => {
    expect(addCivilDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addCivilDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addCivilDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(civilWeekday("2026-12-07")).toBe(1);
    expect(civilDayCount("2026-03-23", "2026-03-29")).toBe(7);
    expect(civilDayCount("2026-12-01", "2026-12-31")).toBe(31);
    expect(eachCivilDate("2026-10-24", "2026-10-26")).toEqual([
      "2026-10-24",
      "2026-10-25",
      "2026-10-26",
    ]);
  });
});

describe("deriveShiftInterval", () => {
  it("derives a same-day shift", () => {
    expect(
      deriveShiftInterval({ date: "2026-12-07", startTime: "09:00", endTime: "17:30" }, berlin)
    ).toEqual({
      startsAt: "2026-12-07T08:00:00.000Z",
      endsAt: "2026-12-07T16:30:00.000Z",
      overnight: false,
      durationMinutes: 510,
    });
  });

  it("ends an overnight shift on the next civil day", () => {
    const interval = deriveShiftInterval(
      { date: "2026-12-31", startTime: "22:00", endTime: "06:00" },
      berlin
    );
    expect(interval).toMatchObject({
      startsAt: "2026-12-31T21:00:00.000Z",
      endsAt: "2027-01-01T05:00:00.000Z",
      overnight: true,
      durationMinutes: 480,
    });
  });

  it("measures overnight shifts across DST changes in real elapsed time", () => {
    // Spring forward: 22:00 → 06:00 loses an hour.
    expect(
      deriveShiftInterval({ date: "2026-03-28", startTime: "22:00", endTime: "06:00" }, berlin)
        .durationMinutes
    ).toBe(420);
    // Fall back: 22:00 → 06:00 gains an hour.
    expect(
      deriveShiftInterval({ date: "2026-10-24", startTime: "22:00", endTime: "06:00" }, berlin)
        .durationMinutes
    ).toBe(540);
  });

  it("accepts equal wall times when the elapsed shift fits within 24 hours", () => {
    expect(
      deriveShiftInterval({ date: "2026-12-07", startTime: "09:00", endTime: "09:00" }, berlin)
        .durationMinutes
    ).toBe(1440);
    expect(
      deriveShiftInterval({ date: "2026-03-28", startTime: "09:00", endTime: "09:00" }, berlin)
        .durationMinutes
    ).toBe(1380);
    expect(
      violation(() =>
        deriveShiftInterval({ date: "2026-10-24", startTime: "09:00", endTime: "09:00" }, berlin)
      )
    ).toBe("INTERVAL_TOO_LONG");
  });

  it("rejects gap times and intervals longer than 24 hours", () => {
    expect(
      violation(() =>
        deriveShiftInterval({ date: "2026-03-29", startTime: "02:15", endTime: "08:00" }, berlin)
      )
    ).toBe("NONEXISTENT_LOCAL_TIME");
    expect(
      violation(() =>
        deriveShiftInterval({ date: "2026-03-28", startTime: "20:00", endTime: "02:30" }, berlin)
      )
    ).toBe("NONEXISTENT_LOCAL_TIME");
    // 01:00 → 00:59 next day across the fold is 24h59m of real time.
    expect(
      violation(() =>
        deriveShiftInterval({ date: "2026-10-25", startTime: "01:00", endTime: "00:59" }, berlin)
      )
    ).toBe("INTERVAL_TOO_LONG");
  });

  it("detects half-open real-time overlap", () => {
    const night = deriveShiftInterval(
      { date: "2026-10-24", startTime: "22:00", endTime: "02:30" },
      berlin
    );
    const early = deriveShiftInterval(
      { date: "2026-10-25", startTime: "02:30", endTime: "06:00" },
      berlin
    );
    // The early shift starts at the first 02:30, exactly when the night shift ends.
    expect(intervalsOverlap(night, early)).toBe(false);
    expect(intervalsOverlap(night, { ...early, startsAt: "2026-10-25T00:00:00.000Z" })).toBe(true);
  });
});
