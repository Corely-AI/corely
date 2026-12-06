import { describe, expect, it } from "vitest";
import type { StaffAbsence, StaffAvailability, StaffPattern } from "@corely/contracts";
import { StaffShiftAvailabilityLookup } from "../application/staff-shift-availability-lookup";
import type { StaffAbsenceRepository } from "../application/ports/staff-absence.port";
import type { StaffAvailabilityRepository } from "../application/ports/staff-availability.port";

const scope = { tenantId: "tenant", workspaceId: "workspace" };
const pattern = (overrides: Partial<StaffPattern> = {}): StaffPattern => ({
  timezone: "Europe/Berlin",
  effectiveFrom: "2026-01-01",
  effectiveUntil: null,
  weeklyHours: [6, 0].map((dayOfWeek) => ({ dayOfWeek, startTime: "22:00", endTime: "06:00" })),
  exceptions: [],
  ...overrides,
});
const revision = (status: "approved" | "cancelled", changedAt: string) => ({
  range: {
    kind: "full-day" as const,
    timezone: "Europe/Berlin",
    startDate: "2026-03-30",
    endDate: "2026-03-31",
  },
  reason: "Private medical reason",
  notes: "Confidential note",
  version: 1,
  status,
  startAt: "2026-03-29T22:00:00.000Z",
  endAt: "2026-03-30T22:00:00.000Z",
  changedAt,
  changedBy: "manager",
});

function lookup(schedule: StaffAvailability, absences: StaffAbsence[] = []) {
  const schedules: StaffAvailabilityRepository = {
    get: async () => schedule,
    save: async () => undefined,
  };
  const records: StaffAbsenceRepository = {
    list: async () => absences,
    get: async () => null,
    save: async () => undefined,
    replay: async () => null,
    saveReplay: async () => undefined,
  };
  return new StaffShiftAvailabilityLookup(schedules, records);
}

describe("StaffShiftAvailabilityLookup (neutral People facts for Shifts)", () => {
  it("returns DST-aware working windows for overnight hours on spring-forward night", async () => {
    const result = await lookup({
      version: 1,
      plans: [
        { revision: 1, startsAt: "2025-12-31T23:00:00.000Z", endsAt: null, pattern: pattern() },
      ],
    }).forStaff(scope, "anna", [
      { startAt: "2026-03-28T21:00:00.000Z", endAt: "2026-03-29T04:00:00.000Z" },
    ]);
    expect(result.patternConfigured).toBe(true);
    // 22:00 CET → 06:00 CEST is 7 real hours.
    expect(result.workingWindows).toEqual([
      { startAt: "2026-03-28T21:00:00.000Z", endAt: "2026-03-29T04:00:00.000Z" },
    ]);
    expect(result.effectiveWindows).toEqual([
      { startAt: "2026-03-28T21:00:00.000Z", endAt: "2026-03-29T04:00:00.000Z" },
    ]);
  });

  it("reports effective coverage of successive plans and gaps between them", async () => {
    const result = await lookup({
      version: 2,
      plans: [
        {
          revision: 1,
          startsAt: "2026-01-01T00:00:00.000Z",
          endsAt: "2026-12-07T11:00:00.000Z",
          pattern: pattern(),
        },
        { revision: 2, startsAt: "2026-12-07T13:00:00.000Z", endsAt: null, pattern: pattern() },
      ],
    }).forStaff(scope, "anna", [
      { startAt: "2026-12-07T08:00:00.000Z", endAt: "2026-12-07T16:00:00.000Z" },
    ]);
    expect(result.effectiveWindows).toEqual([
      { startAt: "2026-12-07T08:00:00.000Z", endAt: "2026-12-07T11:00:00.000Z" },
      { startAt: "2026-12-07T13:00:00.000Z", endAt: "2026-12-07T16:00:00.000Z" },
    ]);
  });

  it("exposes approved absence blocks with the record id only, never reasons or notes", async () => {
    const absence: StaffAbsence = {
      id: "absence-1",
      staffId: "anna",
      workspaceId: "workspace",
      revisions: [revision("approved", "2026-03-01T00:00:00.000Z")],
    };
    const cancelled: StaffAbsence = {
      id: "absence-2",
      staffId: "anna",
      workspaceId: "workspace",
      revisions: [{ ...revision("cancelled", "2026-03-01T00:00:00.000Z") }],
    };
    const result = await lookup({ version: 0, plans: [] }, [absence, cancelled]).forStaff(
      scope,
      "anna",
      [{ startAt: "2026-03-30T06:00:00.000Z", endAt: "2026-03-30T14:00:00.000Z" }]
    );
    expect(result).toEqual({
      staffId: "anna",
      patternConfigured: false,
      workingWindows: [],
      effectiveWindows: [],
      unavailableBlocks: [
        {
          startAt: "2026-03-29T22:00:00.000Z",
          endAt: "2026-03-30T22:00:00.000Z",
          sourceId: "absence-1",
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/Private|Confidential|reason|notes|full-day/);
  });

  it("evaluates working windows when adjacent ranges span more than 62 days", async () => {
    const result = await lookup({
      version: 1,
      plans: [
        { revision: 1, startsAt: "2025-12-31T23:00:00.000Z", endsAt: null, pattern: pattern() },
      ],
    }).forStaff(scope, "anna", [
      { startAt: "2026-01-01T00:00:00.000Z", endAt: "2026-02-01T00:00:00.000Z" },
      { startAt: "2026-02-01T00:00:00.000Z", endAt: "2026-03-01T00:00:00.000Z" },
      { startAt: "2026-03-01T00:00:00.000Z", endAt: "2026-03-31T00:00:00.000Z" },
    ]);
    expect(result.workingWindows).toContainEqual({
      startAt: "2026-03-28T21:00:00.000Z",
      endAt: "2026-03-29T04:00:00.000Z",
    });
  });

  it("rejects unbounded or inverted ranges", async () => {
    const people = lookup({ version: 0, plans: [] });
    await expect(
      people.forStaff(scope, "anna", [
        { startAt: "2026-01-01T00:00:00.000Z", endAt: "2026-04-01T00:00:00.000Z" },
      ])
    ).rejects.toThrow(/62 days/);
    await expect(
      people.forStaff(scope, "anna", [
        { startAt: "2026-01-02T00:00:00.000Z", endAt: "2026-01-01T00:00:00.000Z" },
      ])
    ).rejects.toThrow();
  });
});
