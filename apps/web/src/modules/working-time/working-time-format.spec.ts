import { describe, expect, it } from "vitest";
import {
  correctionInstant,
  formatDuration,
  instantToWallTime,
  shiftMonth,
  wallTimeToInstant,
} from "./working-time-format";

describe("working-time format helpers", () => {
  it("converts workspace wall times to instants across the Berlin DST change", () => {
    expect(wallTimeToInstant("2026-10-24T09:00", "Europe/Berlin")).toBe("2026-10-24T07:00:00.000Z");
    expect(wallTimeToInstant("2026-10-26T09:00", "Europe/Berlin")).toBe("2026-10-26T08:00:00.000Z");
    expect(wallTimeToInstant("2026-11-02T23:30", "Europe/Berlin")).toBe("2026-11-02T22:30:00.000Z");
    expect(wallTimeToInstant("not a time", "Europe/Berlin")).toBeNull();
  });

  it("rejects a DST gap and preserves an unchanged second occurrence with seconds", () => {
    expect(wallTimeToInstant("2026-03-29T02:30", "Europe/Berlin")).toBeNull();
    const stored = "2026-10-25T01:30:45.123Z";
    expect(correctionInstant("2026-10-25T02:30", "Europe/Berlin", stored)).toBe(stored);
    expect(correctionInstant("2026-10-25T03:30", "Europe/Berlin", stored)).toBe(
      "2026-10-25T02:30:00.000Z"
    );
  });

  it("round-trips instants to datetime-local values in the workspace time zone", () => {
    expect(instantToWallTime("2026-03-29T01:30:00.000Z", "Europe/Berlin")).toBe("2026-03-29T03:30");
    expect(instantToWallTime("2026-11-02T07:00:00.000Z", "Europe/Berlin")).toBe("2026-11-02T08:00");
    expect(wallTimeToInstant(instantToWallTime("2026-07-01T10:15:00.000Z", "UTC"), "UTC")).toBe(
      "2026-07-01T10:15:00.000Z"
    );
  });

  it("shifts months across year boundaries and formats durations", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(formatDuration(30600)).toBe("8:30 h");
    expect(formatDuration(0)).toBe("0:00 h");
  });
});
