import { describe, expect, it } from "vitest";
import type { CustodyAssignment, Equipment, EquipmentHistoryEntry } from "@corely/contracts";
import {
  addDays,
  dueDateSource,
  dueDatesOf,
  isInWindow,
  isOpenReminder,
  reminderKey,
  reminderTaskTitle,
} from "../domain/follow-up";

const at = "2026-12-01T09:00:00.000Z";
const equipment = (overrides: Partial<Equipment> = {}) =>
  ({
    id: "item-1",
    assetTag: "LT-0042",
    name: "Laptop of Lena",
    status: "IN_SERVICE",
    warrantyEndDate: "2026-12-31",
    createdAt: at,
    archivedAt: null,
    ...overrides,
  }) as Equipment;
const assignment = (overrides: Partial<CustodyAssignment> = {}) =>
  ({
    id: "custody-1",
    equipmentId: "item-1",
    status: "ACTIVE",
    expectedReturnDate: "2026-12-10",
    createdAt: at,
    ...overrides,
  }) as CustodyAssignment;

describe("equipment due dates", () => {
  it("lists an open return and a warranty, each with the record the date comes from", () => {
    const due = dueDatesOf(equipment(), [assignment()]);
    expect(due.map((item) => [item.kind, item.dueDate, item.sourceId])).toEqual([
      ["RETURN", "2026-12-10", "custody-1"],
      ["WARRANTY", "2026-12-31", "item-1"],
    ]);
    expect(dueDateSource(due[0], [])).toEqual({
      recordType: "custody-assignment",
      recordId: "custody-1",
      field: "expectedReturnDate",
      recordedAt: at,
    });
  });

  it("dates a warranty from the last change of that field, not from any later edit", () => {
    const entry = (when: string, field: string) =>
      ({ at: when, changes: [{ field }] }) as unknown as EquipmentHistoryEntry;
    const [warranty] = dueDatesOf(equipment(), []);
    expect(
      dueDateSource(warranty, [
        entry("2026-12-02T09:00:00.000Z", "warrantyEndDate"),
        entry("2026-12-03T09:00:00.000Z", "location"),
      ]).recordedAt
    ).toBe("2026-12-02T09:00:00.000Z");
    expect(dueDateSource(warranty, []).recordedAt).toBe(at);
  });

  it.each([
    ["returned", equipment({ warrantyEndDate: null }), assignment({ status: "RETURNED" })],
    ["undated", equipment({ warrantyEndDate: null }), assignment({ expectedReturnDate: null })],
    ["another item's", equipment({ warrantyEndDate: null }), assignment({ equipmentId: "item-2" })],
    ["retired", equipment({ status: "RETIRED" }), assignment({ status: "RETURNED" })],
    ["archived", equipment({ archivedAt: at }), assignment({ status: "RETURNED" })],
  ])("has nothing due for %s records", (_name, item, custody) => {
    expect(dueDatesOf(item, [custody])).toEqual([]);
  });

  it("keeps overdue returns but drops long-ended warranties", () => {
    const today = "2026-12-12";
    const [ret, warranty] = dueDatesOf(equipment(), [assignment()]);
    expect(isInWindow({ ...ret, dueDate: "2020-01-01" }, today, 0)).toBe(true);
    expect(isInWindow({ ...warranty, dueDate: "2026-11-12" }, today, 0)).toBe(true);
    expect(isInWindow({ ...warranty, dueDate: "2026-11-11" }, today, 0)).toBe(false);
    expect(isInWindow({ ...ret, dueDate: "2026-12-19" }, today, 7)).toBe(true);
    expect(isInWindow({ ...ret, dueDate: "2026-12-20" }, today, 7)).toBe(false);
  });

  it("adds days across month, leap-day and daylight-saving boundaries", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
  });
});

describe("equipment reminders", () => {
  it("has one key per item, record and date", () => {
    const due = { equipmentId: "a", kind: "RETURN" as const, sourceId: "b", dueDate: "2026-12-10" };
    expect(reminderKey(due)).toBe(reminderKey({ ...due }));
    expect(reminderKey({ ...due, dueDate: "2026-12-11" })).not.toBe(reminderKey(due));
    expect(reminderKey({ ...due, sourceId: "c" })).not.toBe(reminderKey(due));
  });

  it("treats only scheduled and fulfilled reminders as open", () => {
    expect(
      (["SCHEDULED", "TASK_CREATED", "OUTDATED", "BLOCKED", "CANCELLED"] as const).map((status) =>
        isOpenReminder({ status })
      )
    ).toEqual([true, true, false, false, false]);
    expect(isOpenReminder(undefined)).toBe(false);
  });

  it.each(["en", "de", "vi"] as const)("titles the %s task with the date only", (language) => {
    for (const kind of ["RETURN", "WARRANTY"] as const) {
      const title = reminderTaskTitle({ language, kind, dueDate: "2026-12-10" });
      expect(title).toContain("2026-12-10");
      expect(title).not.toMatch(/LT-0042|Lena|Laptop/);
    }
  });
});
