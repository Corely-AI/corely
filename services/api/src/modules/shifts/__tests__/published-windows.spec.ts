import { describe, expect, it } from "vitest";
import type { PlannedShift } from "@corely/contracts";
import { coversInterval, mergeWindows, staffShiftWindows } from "../domain/published-windows";

const at = (time: string) => `2026-12-07T${time}:00.000Z`;
const window = (start: string, end: string) => ({ startAt: at(start), endAt: at(end) });
const shift = (n: number, staffId: string | null, start: string, end: string): PlannedShift => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  date: "2026-12-07",
  startTime: start,
  endTime: end,
  startsAt: at(start),
  endsAt: at(end),
  label: "Desk",
  staffId,
  note: null,
});

describe("published shift windows", () => {
  it("merges touching and overlapping windows", () => {
    expect(
      mergeWindows([window("13:00", "17:00"), window("09:00", "13:00"), window("16:00", "18:00")])
    ).toEqual([window("09:00", "18:00")]);
  });

  it("keeps one staff member's shifts, clipped to the requested range", () => {
    const shifts = [
      shift(1, "anna", "06:00", "10:00"),
      shift(2, "ben", "09:00", "17:00"),
      shift(3, null, "12:00", "14:00"),
    ];
    expect(staffShiftWindows(shifts, "anna", new Date(at("08:00")), new Date(at("20:00")))).toEqual(
      [window("08:00", "10:00")]
    );
    expect(
      staffShiftWindows(shifts, "carla", new Date(at("00:00")), new Date(at("23:00")))
    ).toEqual([]);
  });

  it("covers an interval only inside one merged window", () => {
    const windows = [window("09:00", "13:00"), window("13:00", "17:00")];
    expect(coversInterval(windows, new Date(at("12:00")), new Date(at("14:00")))).toBe(true);
    expect(coversInterval(windows, new Date(at("16:30")), new Date(at("17:30")))).toBe(false);
    expect(coversInterval([], new Date(at("10:00")), new Date(at("11:00")))).toBe(false);
  });
});
