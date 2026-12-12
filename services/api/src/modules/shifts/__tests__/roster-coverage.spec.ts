import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  RosterCoverageSchema,
  RosterPeriodSchema,
  UpdateShiftEligibilitySchema,
  type RosterPeriod,
} from "@corely/contracts";
import {
  normalizeEligibility,
  planCoverageRequirements,
  setCoverageRequirements,
  setShiftEligibility,
  type CoverageRequirementFields,
} from "../domain/coverage-settings";
import { evaluateRosterCoverage, shiftMatchesRequirement } from "../domain/roster-coverage";
import {
  addShifts,
  archiveRosterPeriod,
  createRosterPeriod,
  planShift,
  type PlannedShiftFields,
} from "../domain/roster-period";
import { assignShift, unassignShift } from "../domain/shift-assignment";
import type { StaffAvailabilityFacts } from "../domain/shift-conflicts";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";

const now = "2026-12-05T10:00:00.000Z";
const code = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof ShiftsRuleViolation ? error.code : String(error);
  }
  return "none";
};
const period = (startDate = "2026-12-07", endDate = "2026-12-13"): RosterPeriod =>
  createRosterPeriod(
    { name: "Week 50", timezone: "Europe/Berlin", startDate, endDate },
    { now, newId: randomUUID }
  );
const fields = (overrides: Partial<PlannedShiftFields> = {}): PlannedShiftFields => ({
  date: "2026-12-07",
  startTime: "09:00",
  endTime: "17:00",
  label: "Front desk",
  staffId: null,
  note: null,
  ...overrides,
});
const requirement = (
  overrides: Partial<CoverageRequirementFields> = {}
): CoverageRequirementFields => ({
  date: "2026-12-07",
  startTime: "09:00",
  endTime: "17:00",
  label: "Front desk",
  required: 2,
  ...overrides,
});
const active = (staffId: string, overrides: Partial<StaffAvailabilityFacts> = {}) =>
  [
    staffId,
    {
      staffId,
      active: true,
      patternConfigured: false,
      workingWindows: [],
      effectiveWindows: [],
      unavailableBlocks: [],
      ...overrides,
    },
  ] as const;

function withRoster(
  base: RosterPeriod,
  shifts: PlannedShiftFields[],
  requirements: CoverageRequirementFields[]
) {
  const planned = shifts.map((shift) => planShift(base, shift, randomUUID()));
  const withShifts = addShifts(base, planned, now);
  return {
    planned,
    period: setCoverageRequirements(
      withShifts,
      planCoverageRequirements(base, requirements, randomUUID),
      now
    ),
  };
}

describe("coverage requirements", () => {
  it("derives DST-aware intervals, sorts deterministically and keeps given ids", () => {
    const base = period("2026-03-23", "2026-03-29");
    const id = randomUUID();
    const result = planCoverageRequirements(
      base,
      [
        requirement({ date: "2026-03-28", startTime: "22:00", endTime: "06:00", label: "Night" }),
        requirement({ id, date: "2026-03-23", label: "Desk" }),
      ],
      randomUUID
    );
    expect(result.map((entry) => [entry.label, entry.startsAt, entry.endsAt])).toEqual([
      ["Desk", "2026-03-23T08:00:00.000Z", "2026-03-23T16:00:00.000Z"],
      ["Night", "2026-03-28T21:00:00.000Z", "2026-03-29T04:00:00.000Z"],
    ]);
    expect(result[0].id).toBe(id);
  });

  it("rejects days outside the period, DST-gap times, duplicate ids and the limit", () => {
    const base = period("2026-03-23", "2026-03-29");
    expect(code(() => planCoverageRequirements(base, [requirement()], randomUUID))).toBe(
      "COVERAGE_INVALID"
    );
    expect(
      code(() =>
        planCoverageRequirements(
          base,
          [requirement({ date: "2026-03-29", startTime: "02:30", endTime: "08:00" })],
          randomUUID
        )
      )
    ).toBe("NONEXISTENT_LOCAL_TIME");
    const id = randomUUID();
    expect(
      code(() =>
        planCoverageRequirements(
          base,
          [requirement({ id, date: "2026-03-23" }), requirement({ id, date: "2026-03-24" })],
          randomUUID
        )
      )
    ).toBe("COVERAGE_INVALID");
    expect(
      code(() =>
        planCoverageRequirements(
          base,
          Array.from({ length: 201 }, () => requirement({ date: "2026-03-23" })),
          randomUUID
        )
      )
    ).toBe("LIMIT_EXCEEDED");
  });

  it("advances the version without unpublished roster changes and rejects archived periods", () => {
    const base = period();
    const updated = setCoverageRequirements(
      base,
      planCoverageRequirements(base, [requirement()], randomUUID),
      now
    );
    expect(updated.version).toBe(base.version + 1);
    expect(updated.hasUnpublishedChanges).toBe(false);
    expect(RosterPeriodSchema.parse(updated).coverageRequirements).toHaveLength(1);
    expect(code(() => setShiftEligibility(archiveRosterPeriod(base, now), [], now))).toBe(
      "PERIOD_ARCHIVED"
    );
  });

  it("normalizes eligibility and rejects duplicate labels", () => {
    expect(
      normalizeEligibility([
        { label: " Bar ", staffIds: ["b", "a", "b"] },
        { label: "Desk", staffIds: ["c"] },
      ])
    ).toEqual([
      { label: "Bar", staffIds: ["a", "b"] },
      { label: "Desk", staffIds: ["c"] },
    ]);
    expect(
      code(() =>
        normalizeEligibility([
          { label: "Bar", staffIds: ["a"] },
          { label: "bar ", staffIds: ["b"] },
        ])
      )
    ).toBe("COVERAGE_INVALID");
    expect(
      UpdateShiftEligibilitySchema.safeParse({
        version: 1,
        eligibility: [
          { label: "Bar", staffIds: ["a"] },
          { label: "BAR", staffIds: ["b"] },
        ],
      }).success
    ).toBe(false);
  });

  it("treats periods stored before SHIFT-02 as having no coverage settings", () => {
    const { coverageRequirements: _r, eligibility: _e, ...legacy } = period();
    const parsed = RosterPeriodSchema.parse(legacy);
    expect([parsed.coverageRequirements, parsed.eligibility]).toEqual([[], []]);
  });
});

describe("coverage math", () => {
  it("counts only clean assigned shifts; blocked and open shifts leave a gap", () => {
    const { period: roster, planned } = withRoster(
      period(),
      [
        fields({ staffId: "anna" }),
        fields({ staffId: "ben" }),
        fields({ staffId: null }),
        fields({ staffId: "cara", startTime: "10:00" }), // starts late: does not cover
        fields({ staffId: "dan", label: "Bar" }), // other label
      ],
      [requirement()]
    );
    const coverage = evaluateRosterCoverage({
      period: roster,
      staff: new Map([
        active("anna"),
        active("ben", {
          unavailableBlocks: [
            {
              startAt: "2026-12-07T00:00:00.000Z",
              endAt: "2026-12-08T00:00:00.000Z",
              sourceId: "a1",
            },
          ],
        }),
        active("cara"),
        active("dan"),
      ]),
      otherShifts: [],
      evaluatedAt: now,
    });
    expect(RosterCoverageSchema.parse(coverage)).toEqual(coverage);
    expect(coverage.requirements[0]).toMatchObject({
      required: 2,
      assigned: 1,
      blocked: 1,
      open: 1,
      gap: 1,
      surplus: 0,
      status: "UNDERSTAFFED",
      assignedShiftIds: [planned[0].id],
      blockedShiftIds: [planned[1].id],
      openShiftIds: [planned[2].id],
    });
    expect(coverage.shiftConflicts).toEqual([
      expect.objectContaining({ shiftId: planned[1].id, staffId: "ben" }),
    ]);
    expect(coverage.totals).toEqual({
      requirements: 1,
      requirementsWithGap: 1,
      required: 2,
      assigned: 1,
      open: 1,
      gap: 1,
      shifts: 5,
      openShifts: 1,
      shiftsWithBlockingConflicts: 1,
      shiftsWithWarnings: 0,
    });
    expect(coverage.method).toBe("deterministic-rules");
  });

  it("reports surplus, counts warning-only shifts and flags unknown staff as blocked", () => {
    const { period: roster } = withRoster(
      period(),
      [fields({ staffId: "anna" }), fields({ staffId: "ben" }), fields({ staffId: "ghost" })],
      [requirement({ required: 1 })]
    );
    const coverage = evaluateRosterCoverage({
      period: roster,
      staff: new Map([
        active("anna"),
        active("ben", { patternConfigured: true, effectiveWindows: [], workingWindows: [] }),
      ]),
      otherShifts: [],
      evaluatedAt: now,
    });
    expect(coverage.requirements[0]).toMatchObject({
      assigned: 2,
      blocked: 1,
      gap: 0,
      surplus: 1,
      status: "COVERED",
    });
    expect(coverage.totals).toMatchObject({
      assigned: 1,
      shiftsWithBlockingConflicts: 1,
      shiftsWithWarnings: 1,
    });
  });

  it("matches overnight requirements across the DST fall-back night", () => {
    const { period: roster, planned } = withRoster(
      period("2026-10-19", "2026-10-25"),
      [fields({ date: "2026-10-24", startTime: "21:00", endTime: "07:00", staffId: "anna" })],
      [requirement({ date: "2026-10-24", startTime: "22:00", endTime: "06:00", required: 1 })]
    );
    expect(planned[0].endsAt).toBe("2026-10-25T06:00:00.000Z");
    expect(shiftMatchesRequirement(planned[0], roster.coverageRequirements[0])).toBe(true);
    const coverage = evaluateRosterCoverage({
      period: roster,
      staff: new Map([active("anna")]),
      otherShifts: [],
      evaluatedAt: now,
    });
    expect(coverage.requirements[0]).toMatchObject({ status: "COVERED", gap: 0 });
  });

  it("blocks a cross-period overlap and recomputes after assign/unassign", () => {
    const base = period();
    const { period: roster, planned } = withRoster(
      base,
      [fields()],
      [requirement({ required: 1 })]
    );
    const assigned = assignShift(roster, planned[0].id, "anna", now);
    expect(assigned.period.version).toBe(roster.version + 1);
    expect(assigned.period.hasUnpublishedChanges).toBe(true);
    const other = planShift(
      base,
      fields({ staffId: "anna", startTime: "16:00", endTime: "18:00" }),
      randomUUID()
    );
    const staff = new Map([active("anna")]);
    const blocked = evaluateRosterCoverage({
      period: assigned.period,
      staff,
      otherShifts: [{ ...other, periodId: "other-period" }],
      evaluatedAt: now,
    });
    expect(blocked.requirements[0]).toMatchObject({ assigned: 0, blocked: 1, gap: 1 });
    expect(blocked.shiftConflicts[0].conflicts[0].source).toEqual({
      type: "shifts.shift",
      id: other.id,
      periodId: "other-period",
    });
    const reopened = unassignShift(assigned.period, planned[0].id, now).period;
    expect(
      evaluateRosterCoverage({ period: reopened, staff, otherShifts: [], evaluatedAt: now })
        .requirements[0]
    ).toMatchObject({ assigned: 0, open: 1, gap: 1 });
  });
});
