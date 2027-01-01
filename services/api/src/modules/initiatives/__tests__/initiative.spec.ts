import { describe, expect, it } from "vitest";
import {
  archiveInitiative,
  canReadInitiative,
  compareInitiatives,
  completeInitiative,
  createInitiative,
  reopenInitiative,
  restoreInitiative,
  updateInitiative,
  type InitiativeFields,
} from "../domain/initiative";

const [owner, memberA, memberB] = [1, 2, 3].map(
  (digit) => `00000000-0000-4000-8000-00000000000${digit}`
);
const context = (now = "2027-01-04T10:00:00.000Z") => ({
  now,
  actorUserId: "user-1",
  newId: () => "00000000-0000-4000-8000-0000000000aa",
});
const fields = (overrides: Partial<InitiativeFields> = {}): InitiativeFields => ({
  name: "Move the studio",
  description: null,
  ownerStaffId: owner,
  memberStaffIds: [memberA],
  startDate: null,
  targetDate: "2027-06-30",
  status: "PLANNED",
  ...overrides,
});
const initiative = (overrides: Partial<InitiativeFields> = {}) =>
  createInitiative(fields(overrides), context()).initiative;

describe("initiative rules", () => {
  it("records the initial values and drops the owner from the member list", () => {
    const { initiative: created, history } = createInitiative(
      fields({ memberStaffIds: [owner, memberA] }),
      context()
    );
    expect(created).toMatchObject({ version: 1, memberStaffIds: [memberA], completedAt: null });
    expect(history).toMatchObject({ kind: "CREATED", membersAdded: [memberA], membersRemoved: [] });
    expect(history.changes.map((change) => change.field)).toEqual([
      "name",
      "ownerStaffId",
      "targetDate",
      "status",
    ]);
  });

  it("records only real changes and no version for an unchanged save", () => {
    const current = initiative();
    expect(updateInitiative(current, fields(), context())).toBeNull();
    const change = updateInitiative(
      current,
      fields({ status: "ACTIVE", memberStaffIds: [memberB] }),
      context("2027-01-05T10:00:00.000Z")
    );
    expect(change?.initiative).toMatchObject({ version: 2, updatedAt: "2027-01-05T10:00:00.000Z" });
    expect(change?.history).toMatchObject({
      version: 2,
      changes: [{ field: "status", from: "PLANNED", to: "ACTIVE" }],
      membersAdded: [memberB],
      membersRemoved: [memberA],
    });
  });

  it("rejects a start date after the target date", () => {
    expect(() => initiative({ startDate: "2027-07-01" })).toThrow("on or before the target date");
  });

  it("keeps completed and archived initiatives read-only until reopened or restored", () => {
    const completed = completeInitiative(initiative(), context()).initiative;
    expect(completed).toMatchObject({
      status: "COMPLETED",
      completedAt: "2027-01-04T10:00:00.000Z",
    });
    expect(() => updateInitiative(completed, fields(), context())).toThrow("Reopen it first");
    expect(() => completeInitiative(completed, context())).toThrow("Reopen it first");
    expect(reopenInitiative(completed, context()).initiative).toMatchObject({
      status: "ACTIVE",
      completedAt: null,
      version: 3,
    });
    expect(() => reopenInitiative(initiative(), context())).toThrow("Only a completed");

    const archived = archiveInitiative(completed, context()).initiative;
    expect(() => reopenInitiative(archived, context())).toThrow("Restore it first");
    expect(() => archiveInitiative(archived, context())).toThrow("Restore it first");
    expect(restoreInitiative(archived, context()).initiative).toMatchObject({
      archivedAt: null,
      status: "COMPLETED",
    });
    expect(() => restoreInitiative(completed, context())).toThrow("not archived");
  });

  it("sorts by target date, undated last, then by name", () => {
    const sorted = [
      initiative({ name: "A", targetDate: null }),
      initiative({ name: "Z", targetDate: "9999-12-31" }),
      initiative({ name: "C" }),
      initiative({ name: "B" }),
    ].sort(compareInitiatives);
    expect(sorted.map(({ name }) => name)).toEqual(["B", "C", "Z", "A"]);
  });

  it("lets managers, the owner and members read, and nobody else", () => {
    const current = initiative();
    const reads = (staffId: string | null, canManage = false) =>
      canReadInitiative(current, { staffId, canManage });
    expect([reads(owner), reads(memberA), reads(null, true)]).toEqual([true, true, true]);
    expect([reads(memberB), reads(null)]).toEqual([false, false]);
  });
});
