import { describe, expect, it } from "vitest";
import type { PlannedShift } from "@corely/contracts";
import {
  affectedStaffIds,
  ownShiftChanges,
  planPublicationDelivery,
  shiftChanges,
  summarizeRosterChanges,
} from "../domain/publication-diff";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const shift = (n: number, staffId: string | null, overrides: Partial<PlannedShift> = {}) =>
  ({
    id: id(n),
    date: "2026-12-07",
    startTime: "09:00",
    endTime: "17:00",
    startsAt: "2026-12-07T08:00:00.000Z",
    endsAt: "2026-12-07T16:00:00.000Z",
    label: "Desk",
    staffId,
    note: null,
    ...overrides,
  }) satisfies PlannedShift;

describe("roster publication diff", () => {
  it("marks every shift added for the first publication", () => {
    const summary = summarizeRosterChanges(null, [shift(1, "anna"), shift(2, null)]);
    expect(summary).toEqual({
      previousVersion: null,
      staff: [{ staffId: "anna", added: [id(1)], removed: [], changed: [] }],
      openShifts: { added: [id(2)], removed: [], changed: [] },
      totals: { added: 2, removed: 0, changed: 0 },
    });
    expect(affectedStaffIds(summary)).toEqual(["anna"]);
  });

  it("splits reassignment into removed and added, and reports visible field changes", () => {
    const previous = [
      shift(1, "anna"),
      shift(2, "ben"),
      shift(3, null),
      shift(4, "carla"),
      shift(5, "dora"),
    ];
    const current = [
      shift(1, "ben"), // reassigned anna → ben
      shift(2, "ben", { endTime: "18:00", endsAt: "2026-12-07T17:00:00.000Z" }), // changed
      shift(3, "anna"), // open shift claimed by anna
      shift(4, "carla"), // unchanged
      shift(6, null), // new open shift
      // shift 5 removed
    ];
    const summary = summarizeRosterChanges({ version: 2, shifts: previous }, current);
    expect(summary.previousVersion).toBe(2);
    expect(summary.staff).toEqual([
      { staffId: "anna", added: [id(3)], removed: [id(1)], changed: [] },
      { staffId: "ben", added: [id(1)], removed: [], changed: [id(2)] },
      { staffId: "dora", added: [], removed: [id(5)], changed: [] },
    ]);
    expect(summary.openShifts).toEqual({ added: [id(6)], removed: [id(3)], changed: [] });
    expect(summary.totals).toEqual({ added: 3, removed: 3, changed: 1 });
    expect(affectedStaffIds(summary)).not.toContain("carla");
  });

  it("treats a note or label change as changed and ignores order", () => {
    const previous = [shift(1, "anna"), shift(2, "anna")];
    expect(shiftChanges(previous, [...previous].reverse())).toEqual([]);
    const changes = shiftChanges(previous, [shift(2, "anna"), shift(1, "anna", { note: "Keys" })]);
    expect(changes).toEqual([
      { kind: "changed", staffId: "anna", shift: expect.objectContaining({ id: id(1) }) },
    ]);
    expect(summarizeRosterChanges({ version: 1, shifts: previous }, previous).staff).toEqual([]);
  });

  it("returns one staff member's own shifts with markers and removals only", () => {
    const previous = [shift(1, "anna"), shift(2, "anna"), shift(3, "ben")];
    const current = [
      shift(1, "anna", { label: "Late desk" }),
      shift(3, "ben", { note: "Ben's private remark" }),
      shift(4, "anna"),
    ];
    const own = ownShiftChanges("anna", previous, current);
    expect(own.shifts.map(({ shift: item, change }) => [item.id, change])).toEqual([
      [id(1), "CHANGED"],
      [id(4), "ADDED"],
    ]);
    expect(own.removed.map((item) => item.id)).toEqual([id(2)]);
    expect(JSON.stringify(own)).not.toContain("ben");
  });
});

describe("publication delivery ordering", () => {
  const plan = (
    eventVersion: number,
    latestVersion: number | null,
    lastDeliveredVersion: number | null,
    archived = false
  ) => planPublicationDelivery({ eventVersion, latestVersion, lastDeliveredVersion, archived });

  it("delivers only the latest publication, against the last delivered one", () => {
    expect(plan(1, 1, null)).toEqual({ action: "deliver", baselineVersion: null });
    expect(plan(3, 3, 1)).toEqual({ action: "deliver", baselineVersion: 1 });
  });

  it("skips superseded, replayed, unknown and archived deliveries", () => {
    expect(plan(2, 3, null)).toEqual({ action: "skip", reason: "superseded" });
    expect(plan(3, 3, 3)).toEqual({ action: "skip", reason: "delivered" });
    expect(plan(1, 3, 3)).toEqual({ action: "skip", reason: "superseded" });
    expect(plan(4, 3, 1)).toEqual({ action: "skip", reason: "unknown-version" });
    expect(plan(1, null, null)).toEqual({ action: "skip", reason: "unpublished" });
    expect(plan(2, 2, 1, true)).toEqual({ action: "skip", reason: "archived" });
  });

  it("converges to the latest version for any arrival order", () => {
    const orders = [
      [1, 2, 3],
      [3, 2, 1],
      [2, 3, 1, 3],
      [3, 3, 1],
    ];
    for (const order of orders) {
      let delivered: number | null = null;
      const deliveries: number[] = [];
      for (const version of order) {
        const result = plan(version, 3, delivered);
        if (result.action === "deliver") {
          delivered = version;
          deliveries.push(version);
        }
      }
      expect(delivered).toBe(3);
      expect(deliveries).toEqual([3]);
    }
  });
});
