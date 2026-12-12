import { describe, expect, it } from "vitest";
import { intersectStaffWindows, staffWindowsCover } from "../domain/staff-window-intersection";

const at = (time: string) => `2026-12-07T${time}:00.000Z`;
const window = (start: string, end: string) => ({ startAt: at(start), endAt: at(end) });

describe("Booking staff window intersection", () => {
  it("intersects People availability with published shifts", () => {
    const people = [window("08:00", "12:00"), window("13:00", "18:00")];
    const shifts = [window("10:00", "15:00"), window("17:00", "20:00")];
    expect(intersectStaffWindows(people, shifts)).toEqual([
      window("10:00", "12:00"),
      window("13:00", "15:00"),
      window("17:00", "18:00"),
    ]);
    expect(intersectStaffWindows(people, [])).toEqual([]);
    expect(staffWindowsCover(shifts, new Date(at("10:00")), new Date(at("15:00")))).toBe(true);
    expect(staffWindowsCover(shifts, new Date(at("14:30")), new Date(at("17:30")))).toBe(false);
  });
});
