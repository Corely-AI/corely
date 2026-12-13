import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ShiftConflictSchema, type PlannedShift, type RosterPeriod } from "@corely/contracts";
import { createRosterPeriod, planShift, type PlannedShiftFields } from "../domain/roster-period";
import {
  assignmentDecision,
  evaluateShiftConflicts,
  isEligible,
  type RosterShiftRef,
  type StaffAvailabilityFacts,
} from "../domain/shift-conflicts";

const berlin = (startDate: string, endDate: string): RosterPeriod =>
  createRosterPeriod(
    { name: "Fixture", timezone: "Europe/Berlin", startDate, endDate },
    { now: "2026-01-01T00:00:00.000Z", newId: randomUUID }
  );
const shiftIn = (period: RosterPeriod, overrides: Partial<PlannedShiftFields> = {}): PlannedShift =>
  planShift(
    period,
    {
      date: period.startDate,
      startTime: "09:00",
      endTime: "17:00",
      label: "Front desk",
      staffId: "anna",
      note: null,
      ...overrides,
    },
    randomUUID()
  );
const ref = (shift: PlannedShift, periodId: string): RosterShiftRef => ({ ...shift, periodId });
const facts = (overrides: Partial<StaffAvailabilityFacts> = {}): StaffAvailabilityFacts => ({
  staffId: "anna",
  active: true,
  patternConfigured: false,
  workingWindows: [],
  effectiveWindows: [],
  unavailableBlocks: [],
  ...overrides,
});
const evaluate = (
  shift: PlannedShift,
  options: {
    others?: RosterShiftRef[];
    staff?: StaffAvailabilityFacts | null;
    eligibility?: { label: string; staffIds: string[] }[];
  } = {}
) =>
  evaluateShiftConflicts({
    shift,
    periodId: "period-a",
    staffId: shift.staffId ?? "anna",
    rosterShifts: options.others ?? [],
    eligibility: options.eligibility ?? [],
    staff: options.staff === undefined ? facts() : options.staff,
  });
const codes = (list: { code: string }[]) => list.map((conflict) => conflict.code);

describe("shift conflict engine", () => {
  it("returns no conflicts for an active, eligible, unconfigured staff member", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    expect(evaluate(shiftIn(period))).toEqual([]);
  });

  it("blocks same-staff overlaps, cites the other shift and ignores touching shifts", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const shift = shiftIn(period);
    const overlapping = shiftIn(period, { startTime: "16:00", endTime: "20:00" });
    const touching = shiftIn(period, { startTime: "17:00", endTime: "21:00" });
    const otherStaff = shiftIn(period, { staffId: "ben" });
    const result = evaluate(shift, {
      others: [
        ref(shift, "period-a"),
        ref(overlapping, "period-b"),
        ref(touching, "period-a"),
      ].concat(ref(otherStaff, "period-a")),
    });
    expect(result).toEqual([
      {
        code: "OVERLAP",
        severity: "BLOCKING",
        message: expect.any(String),
        source: { type: "shifts.shift", id: overlapping.id, periodId: "period-b" },
        startsAt: "2026-12-07T15:00:00.000Z",
        endsAt: "2026-12-07T16:00:00.000Z",
      },
    ]);
    expect(assignmentDecision(result, true)).toBe("BLOCKED");
  });

  it("detects an overnight shift overlapping the next morning in real time", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const night = shiftIn(period, { startTime: "22:00", endTime: "06:00" });
    const morning = shiftIn(period, { date: "2026-12-08", startTime: "05:30", endTime: "12:00" });
    expect(night.endsAt).toBe("2026-12-08T05:00:00.000Z");
    const result = evaluate(morning, { others: [ref(night, "period-a")] });
    expect(result[0]).toMatchObject({
      code: "OVERLAP",
      startsAt: "2026-12-08T04:30:00.000Z",
      endsAt: "2026-12-08T05:00:00.000Z",
    });
  });

  it("uses real instants on DST nights in Europe/Berlin (spring-forward 7 h, fall-back 9 h)", () => {
    const spring = shiftIn(berlin("2026-03-28", "2026-03-29"), {
      date: "2026-03-28",
      startTime: "22:00",
      endTime: "06:00",
    });
    expect([spring.startsAt, spring.endsAt]).toEqual([
      "2026-03-28T21:00:00.000Z",
      "2026-03-29T04:00:00.000Z",
    ]);
    // A working window of exactly the 7 real hours covers the shift: no warning.
    const springWindow = { startAt: spring.startsAt, endAt: spring.endsAt };
    const covered = facts({
      patternConfigured: true,
      workingWindows: [springWindow],
      effectiveWindows: [
        { startAt: "2026-01-01T00:00:00.000Z", endAt: "2027-01-01T00:00:00.000Z" },
      ],
    });
    expect(evaluate(spring, { staff: covered })).toEqual([]);

    const fall = shiftIn(berlin("2026-10-24", "2026-10-25"), {
      date: "2026-10-24",
      startTime: "22:00",
      endTime: "06:00",
    });
    expect([fall.startsAt, fall.endsAt]).toEqual([
      "2026-10-24T20:00:00.000Z",
      "2026-10-25T05:00:00.000Z",
    ]);
    // Working hours that end at 05:00 local (04:00Z after the fold) leave the last real hour out.
    const partial = facts({
      patternConfigured: true,
      workingWindows: [{ startAt: fall.startsAt, endAt: "2026-10-25T04:00:00.000Z" }],
      effectiveWindows: [
        { startAt: "2026-01-01T00:00:00.000Z", endAt: "2027-01-01T00:00:00.000Z" },
      ],
    });
    expect(evaluate(fall, { staff: partial })).toEqual([
      expect.objectContaining({
        code: "OUTSIDE_WORKING_PATTERN",
        severity: "WARNING",
        source: { type: "people.working-pattern", id: "anna", periodId: null },
        startsAt: "2026-10-25T04:00:00.000Z",
        endsAt: "2026-10-25T05:00:00.000Z",
      }),
    ]);
  });

  it("blocks approved absences and cites only the People record id", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const shift = shiftIn(period);
    const staff = facts({
      unavailableBlocks: [
        {
          startAt: "2026-12-07T12:00:00.000Z",
          endAt: "2026-12-08T00:00:00.000Z",
          sourceId: "abs-1",
        },
        // Ends exactly when the shift starts: no conflict.
        {
          startAt: "2026-12-06T23:00:00.000Z",
          endAt: "2026-12-07T08:00:00.000Z",
          sourceId: "abs-0",
        },
      ],
    });
    const result = evaluate(shift, { staff });
    expect(result).toHaveLength(1);
    expect(ShiftConflictSchema.parse(result[0])).toEqual({
      code: "APPROVED_ABSENCE",
      severity: "BLOCKING",
      message: "Overlaps an approved absence recorded in People",
      source: { type: "people.absence", id: "abs-1", periodId: null },
      startsAt: "2026-12-07T12:00:00.000Z",
      endsAt: "2026-12-07T16:00:00.000Z",
    });
    expect(JSON.stringify(result)).not.toMatch(/reason|notes|kind|sick|vacation/i);
  });

  it("warns when no pattern is in effect for part of the shift (effective dates)", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const shift = shiftIn(period);
    const staff = facts({
      patternConfigured: true,
      // The pattern takes effect at 12:00 local; hours are open all day once effective.
      effectiveWindows: [
        { startAt: "2026-12-07T11:00:00.000Z", endAt: "2027-01-01T00:00:00.000Z" },
      ],
      workingWindows: [{ startAt: "2026-12-07T11:00:00.000Z", endAt: "2026-12-07T16:00:00.000Z" }],
    });
    const result = evaluate(shift, { staff });
    expect(codes(result)).toEqual(["PATTERN_NOT_EFFECTIVE"]);
    expect(result[0]).toMatchObject({
      startsAt: "2026-12-07T08:00:00.000Z",
      endsAt: "2026-12-07T11:00:00.000Z",
    });
    expect(assignmentDecision(result, false)).toBe("WARNINGS_UNACKNOWLEDGED");
    expect(assignmentDecision(result, true)).toBe("ALLOWED");
    // A pattern that ended before the shift: the whole shift is "not effective", not "outside".
    const ended = facts({ patternConfigured: true, effectiveWindows: [], workingWindows: [] });
    expect(codes(evaluate(shift, { staff: ended }))).toEqual(["PATTERN_NOT_EFFECTIVE"]);
  });

  it("blocks archived and unknown staff", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const shift = shiftIn(period);
    expect(codes(evaluate(shift, { staff: facts({ active: false }) }))).toEqual(["ARCHIVED_STAFF"]);
    expect(evaluate(shift, { staff: null })[0]).toMatchObject({
      code: "ARCHIVED_STAFF",
      source: { type: "people.staff", id: "anna" },
    });
  });

  it("applies label eligibility case-insensitively; labels without an entry are open to all", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const shift = shiftIn(period, { label: "  Front Desk " });
    const eligibility = [{ label: "front desk", staffIds: ["ben"] }];
    expect(isEligible(eligibility, "Bar", "anna")).toBe(true);
    expect(isEligible(eligibility, "FRONT DESK", "ben")).toBe(true);
    expect(evaluate(shift, { eligibility })[0]).toMatchObject({
      code: "NOT_ELIGIBLE",
      severity: "BLOCKING",
      source: { type: "shifts.eligibility", id: "front desk" },
    });
  });

  it("orders blocking conflicts before warnings deterministically", () => {
    const period = berlin("2026-12-07", "2026-12-13");
    const shift = shiftIn(period);
    const other = shiftIn(period, { startTime: "08:00", endTime: "10:00" });
    const staff = facts({
      patternConfigured: true,
      effectiveWindows: [
        { startAt: "2026-01-01T00:00:00.000Z", endAt: "2027-01-01T00:00:00.000Z" },
      ],
      workingWindows: [],
      unavailableBlocks: [
        { startAt: "2026-12-07T15:00:00.000Z", endAt: "2026-12-07T18:00:00.000Z", sourceId: "abs" },
      ],
    });
    const input = { others: [ref(other, "period-a")], staff, eligibility: [] };
    const first = evaluate(shift, input);
    expect(codes(first)).toEqual(["APPROVED_ABSENCE", "OVERLAP", "OUTSIDE_WORKING_PATTERN"]);
    expect(evaluate(shift, input)).toEqual(first);
  });
});
