import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  CreateRosterPeriodSchema,
  PlannedShiftInputSchema,
  RosterPeriodSchema,
  RosterPublicationSchema,
  SHIFTS_LIMITS,
  type RosterPeriod,
} from "@corely/contracts";
import {
  addShifts,
  archiveRosterPeriod,
  assignedStaffIds,
  createRosterPeriod,
  planShift,
  publishRosterPeriod,
  removeShift,
  renameRosterPeriod,
  replaceShift,
  type PlannedShiftFields,
} from "../domain/roster-period";
import {
  archiveShiftTemplate,
  createShiftTemplate,
  expandShiftTemplate,
  updateShiftTemplate,
} from "../domain/shift-template";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";

const context = { now: "2026-12-05T10:00:00.000Z", newId: randomUUID };
const code = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof ShiftsRuleViolation ? error.code : String(error);
  }
  return "none";
};
const fields = (overrides: Partial<PlannedShiftFields> = {}): PlannedShiftFields => ({
  date: "2026-12-07",
  startTime: "09:00",
  endTime: "17:00",
  label: "Front desk",
  staffId: null,
  note: null,
  ...overrides,
});
const period = (startDate = "2026-12-07", endDate = "2026-12-13"): RosterPeriod =>
  createRosterPeriod({ name: "Week 50", timezone: "Europe/Berlin", startDate, endDate }, context);

describe("roster period bounds", () => {
  it("accepts 1 to 31 civil days and rejects longer or inverted periods", () => {
    expect(period("2026-12-07", "2026-12-07").status).toBe("DRAFT");
    expect(period("2026-12-01", "2026-12-31").endDate).toBe("2026-12-31");
    expect(code(() => period("2026-12-01", "2027-01-01"))).toBe("INVALID_PERIOD");
    expect(
      CreateRosterPeriodSchema.safeParse({
        name: "x",
        timezone: "Europe/Berlin",
        startDate: "2026-12-08",
        endDate: "2026-12-07",
      }).success
    ).toBe(false);
    expect(
      CreateRosterPeriodSchema.safeParse({
        name: "x",
        timezone: "Mars/Olympus",
        startDate: "2026-12-07",
        endDate: "2026-12-07",
      }).success
    ).toBe(false);
    expect(
      CreateRosterPeriodSchema.safeParse({
        name: "x",
        timezone: "Europe/Berlin",
        startDate: "2026-02-29",
        endDate: "2026-03-01",
      }).success
    ).toBe(false);
  });

  it("validates contract inputs for shifts", () => {
    expect(PlannedShiftInputSchema.safeParse({ ...fields(), startTime: "9:00" }).success).toBe(
      false
    );
    expect(PlannedShiftInputSchema.safeParse({ ...fields(), endTime: "09:00" }).success).toBe(
      false
    );
    expect(PlannedShiftInputSchema.safeParse({ ...fields(), label: "x".repeat(81) }).success).toBe(
      false
    );
    expect(PlannedShiftInputSchema.parse({ ...fields(), note: "" }).note).toBeNull();
  });
});

describe("planned shifts in the working draft", () => {
  it("requires a start day inside the period and allows an overnight end after it", () => {
    const draft = period();
    expect(code(() => planShift(draft, fields({ date: "2026-12-06" }), randomUUID()))).toBe(
      "SHIFT_OUTSIDE_PERIOD"
    );
    expect(code(() => planShift(draft, fields({ date: "2026-12-14" }), randomUUID()))).toBe(
      "SHIFT_OUTSIDE_PERIOD"
    );
    const lastNight = planShift(
      draft,
      fields({ date: "2026-12-13", startTime: "22:00", endTime: "06:00" }),
      randomUUID()
    );
    expect(lastNight.endsAt).toBe("2026-12-14T05:00:00.000Z");
  });

  it("versions every change, keeps shifts ordered and marks unpublished changes", () => {
    const draft = period();
    const late = planShift(draft, fields({ startTime: "14:00", endTime: "22:00" }), randomUUID());
    const early = planShift(draft, fields({ startTime: "06:00", endTime: "14:00" }), randomUUID());
    const withShifts = addShifts(draft, [late, early], context.now);
    expect(withShifts.version).toBe(2);
    expect(withShifts.hasUnpublishedChanges).toBe(true);
    expect(withShifts.shifts.map((shift) => shift.id)).toEqual([early.id, late.id]);
    const updated = replaceShift(withShifts, late.id, fields({ staffId: "staff-1" }), context.now);
    expect(updated.previous.staffId).toBeNull();
    expect(updated.period.version).toBe(3);
    expect(assignedStaffIds(updated.period.shifts)).toEqual(["staff-1"]);
    const removed = removeShift(updated.period, early.id, context.now);
    expect(removed.period.shifts).toHaveLength(1);
    expect(code(() => removeShift(removed.period, early.id, context.now))).toBe("SHIFT_NOT_FOUND");
    expect(RosterPeriodSchema.parse(removed.period)).toEqual(removed.period);
  });

  it("enforces the shift limit", () => {
    const draft = period();
    const shift = planShift(draft, fields(), randomUUID());
    const full = Array.from({ length: SHIFTS_LIMITS.shiftsPerPeriod }, () => ({
      ...shift,
      id: randomUUID(),
    }));
    expect(addShifts(draft, full, context.now).shifts).toHaveLength(500);
    expect(code(() => addShifts(draft, [...full, shift], context.now))).toBe("LIMIT_EXCEEDED");
  });

  it("rejects every change to an archived period", () => {
    const draft = addShifts(period(), [planShift(period(), fields(), randomUUID())], context.now);
    const archived = archiveRosterPeriod(draft, context.now);
    expect(archived.status).toBe("ARCHIVED");
    expect(code(() => renameRosterPeriod(archived, "x", context.now))).toBe("PERIOD_ARCHIVED");
    expect(code(() => addShifts(archived, [], context.now))).toBe("PERIOD_ARCHIVED");
    expect(code(() => removeShift(archived, draft.shifts[0].id, context.now))).toBe(
      "PERIOD_ARCHIVED"
    );
    expect(code(() => archiveRosterPeriod(archived, context.now))).toBe("PERIOD_ARCHIVED");
    expect(code(() => publishRosterPeriod(archived, { now: context.now, userId: "u" }))).toBe(
      "PERIOD_ARCHIVED"
    );
  });
});

describe("roster publication history", () => {
  it("publishes immutable, incrementing snapshots and advances the draft version", () => {
    const draft = addShifts(period(), [planShift(period(), fields(), randomUUID())], context.now);
    const first = publishRosterPeriod(draft, { now: "2026-12-05T11:00:00.000Z", userId: "m" });
    expect(first.publication).toMatchObject({
      version: 1,
      sourceDraftVersion: draft.version,
      publishedByUserId: "m",
    });
    expect(first.period).toMatchObject({
      status: "PUBLISHED",
      publishedVersion: 1,
      hasUnpublishedChanges: false,
      version: draft.version + 1,
    });
    expect(RosterPublicationSchema.parse(first.publication)).toEqual(first.publication);
    expect(code(() => publishRosterPeriod(first.period, { now: context.now, userId: "m" }))).toBe(
      "NOTHING_TO_PUBLISH"
    );
    const snapshot = structuredClone(first.publication);
    const edited = replaceShift(
      first.period,
      draft.shifts[0].id,
      fields({ startTime: "10:00" }),
      context.now
    ).period;
    expect(edited.hasUnpublishedChanges).toBe(true);
    const second = publishRosterPeriod(edited, { now: "2026-12-05T12:00:00.000Z", userId: "m" });
    expect(second.publication.version).toBe(2);
    expect(second.publication.shifts[0].startTime).toBe("10:00");
    // The first snapshot is untouched by later edits and publications.
    expect(first.publication).toEqual(snapshot);
  });

  it("stops at the publication limit", () => {
    const draft = {
      ...addShifts(period(), [], context.now),
      publishedVersion: SHIFTS_LIMITS.publicationsPerPeriod,
    };
    expect(code(() => publishRosterPeriod(draft, { now: context.now, userId: "m" }))).toBe(
      "LIMIT_EXCEEDED"
    );
  });

  it("allows a first publication of an empty roster", () => {
    expect(
      publishRosterPeriod(period(), { now: context.now, userId: "m" }).publication.shifts
    ).toEqual([]);
  });
});

describe("shift templates", () => {
  const entry = { dayOfWeek: 1, startTime: "09:00", endTime: "17:00", label: "Desk", headcount: 2 };

  it("expands open shifts per matching weekday and headcount in the period timezone", () => {
    const template = createShiftTemplate(
      { name: "Weekdays", entries: [entry, { ...entry, dayOfWeek: 0, headcount: 1 }] },
      context
    );
    // 2026-12-07 is a Monday; the week has one Monday and one Sunday.
    const shifts = expandShiftTemplate(template, period(), randomUUID);
    expect(shifts).toHaveLength(3);
    expect(shifts.every((shift) => shift.staffId === null)).toBe(true);
    expect(shifts.filter((shift) => shift.date === "2026-12-07")).toHaveLength(2);
    expect(shifts.find((shift) => shift.date === "2026-12-13")?.startsAt).toBe(
      "2026-12-13T08:00:00.000Z"
    );
  });

  it("rejects applying a template time that does not exist on a DST day", () => {
    const template = createShiftTemplate(
      {
        name: "Night",
        entries: [{ ...entry, dayOfWeek: 0, startTime: "02:30", endTime: "06:00" }],
      },
      context
    );
    const march = createRosterPeriod(
      { name: "March", timezone: "Europe/Berlin", startDate: "2026-03-23", endDate: "2026-03-29" },
      context
    );
    expect(code(() => expandShiftTemplate(template, march, randomUUID))).toBe(
      "NONEXISTENT_LOCAL_TIME"
    );
  });

  it("versions updates and refuses archived templates", () => {
    const template = createShiftTemplate({ name: "A", entries: [entry] }, context);
    const updated = updateShiftTemplate(template, { name: "B", entries: [entry] }, context);
    expect(updated).toMatchObject({ name: "B", version: 2 });
    const archived = archiveShiftTemplate(updated, context.now);
    expect(
      code(() => updateShiftTemplate(archived, { name: "C", entries: [entry] }, context))
    ).toBe("TEMPLATE_ARCHIVED");
    expect(code(() => expandShiftTemplate(archived, period(), randomUUID))).toBe(
      "TEMPLATE_ARCHIVED"
    );
    expect(code(() => createShiftTemplate({ name: "Empty", entries: [] }, context))).toBe(
      "LIMIT_EXCEEDED"
    );
  });

  it("rejects a template expansion beyond the period shift limit", () => {
    const template = createShiftTemplate(
      {
        name: "Huge",
        entries: Array.from({ length: 7 }, (_, dayOfWeek) => ({
          ...entry,
          dayOfWeek,
          headcount: 20,
        })),
      },
      context
    );
    const month = createRosterPeriod(
      { name: "Dec", timezone: "Europe/Berlin", startDate: "2026-12-01", endDate: "2026-12-31" },
      context
    );
    expect(code(() => expandShiftTemplate(template, month, randomUUID))).toBe("LIMIT_EXCEEDED");
  });
});
