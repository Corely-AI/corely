import { describe, expect, it } from "vitest";
import { InitiativeHistoryEntrySchema, InitiativeSchema, type Initiative } from "@corely/contracts";
import { archiveInitiative, completeInitiative, createInitiative } from "../domain/initiative";
import {
  addMilestone,
  changeMilestone,
  orderMilestones,
  removeMilestone,
  setMilestoneReached,
} from "../domain/milestones";

const owner = "00000000-0000-4000-8000-000000000001";
let sequence = 0;
const context = {
  now: "2027-01-04T10:00:00.000Z",
  actorUserId: "user-1",
  newId: () => `00000000-0000-4000-8000-${String((sequence += 1)).padStart(12, "0")}`,
};
const empty = () =>
  createInitiative(
    {
      name: "Move the studio",
      description: null,
      ownerStaffId: owner,
      memberStaffIds: [],
      startDate: null,
      targetDate: null,
      status: "ACTIVE",
    },
    context
  ).initiative;
const withMilestones = (...names: string[]) =>
  names.reduce<Initiative>(
    (current, name) => addMilestone(current, { name, targetDate: null }, context).initiative,
    empty()
  );
const names = (initiative: Initiative) => initiative.milestones.map(({ name }) => name);

describe("milestone rules", () => {
  it("adds milestones at the end as new record versions with history", () => {
    const current = withMilestones("Sign lease");
    const { initiative, history } = addMilestone(
      current,
      { name: "Open doors", targetDate: "2027-06-30" },
      context
    );
    expect(names(initiative)).toEqual(["Sign lease", "Open doors"]);
    expect(initiative.version).toBe(current.version + 1);
    expect(history).toMatchObject({
      kind: "MILESTONE_ADDED",
      changes: [],
      milestone: { name: "Open doors", targetDate: "2027-06-30", reachedAt: null },
    });
  });

  it("changes, reaches and reopens one milestone and ignores commands without effect", () => {
    const current = withMilestones("Sign lease", "Open doors");
    const [{ id }] = current.milestones;
    expect(changeMilestone(current, id, { name: "Sign lease", targetDate: null }, context)).toBe(
      null
    );
    const changed = changeMilestone(
      current,
      id,
      { name: "Lease signed", targetDate: "2027-02-01" },
      context
    );
    expect(names(changed!.initiative)).toEqual(["Lease signed", "Open doors"]);
    const reached = setMilestoneReached(changed!.initiative, id, true, context)!.initiative;
    expect(reached.milestones[0].reachedAt).toBe(context.now);
    expect(reached.status).toBe("ACTIVE");
    expect(setMilestoneReached(reached, id, true, context)).toBeNull();
    const reopened = setMilestoneReached(reached, id, false, context);
    expect(reopened?.history.kind).toBe("MILESTONE_REOPENED");
    expect(reopened?.initiative.milestones[0].reachedAt).toBeNull();
  });

  it("reorders only with every milestone named once", () => {
    const current = withMilestones("A", "B", "C");
    const [a, b, c] = current.milestones.map(({ id }) => id);
    expect(names(orderMilestones(current, [c, a, b], context)!.initiative)).toEqual([
      "C",
      "A",
      "B",
    ]);
    expect(orderMilestones(current, [a, b, c], context)).toBeNull();
    for (const invalid of [
      [a, b],
      [a, b, b],
      [a, b, c, c],
      [a, b, owner],
    ]) {
      expect(() => orderMilestones(current, invalid, context)).toThrow("every milestone once");
    }
  });

  it("removes a milestone and remembers it in the history", () => {
    const current = withMilestones("A", "B");
    const { initiative, history } = removeMilestone(current, current.milestones[0].id, context);
    expect(names(initiative)).toEqual(["B"]);
    expect(history).toMatchObject({ kind: "MILESTONE_REMOVED", milestone: { name: "A" } });
    expect(() => removeMilestone(initiative, current.milestones[0].id, context)).toThrow(
      "no longer exists"
    );
  });

  it("blocks milestone changes on completed and archived initiatives and above the limit", () => {
    const current = withMilestones("A");
    const fields = { name: "B", targetDate: null };
    expect(() =>
      addMilestone(completeInitiative(current, context).initiative, fields, context)
    ).toThrow("Reopen it first");
    expect(() =>
      removeMilestone(
        archiveInitiative(current, context).initiative,
        current.milestones[0].id,
        context
      )
    ).toThrow("Restore it first");
    const full = withMilestones(...Array.from({ length: 50 }, (_, index) => `M${index}`));
    expect(() => addMilestone(full, fields, context)).toThrow("at most 50");
  });

  it("reads records and history saved before milestones existed", () => {
    const { milestones: _milestones, ...record } = empty();
    expect(InitiativeSchema.parse(record).milestones).toEqual([]);
    expect(
      InitiativeHistoryEntrySchema.parse({
        initiativeId: record.id,
        version: 1,
        kind: "CREATED",
        at: context.now,
        actorUserId: "user-1",
        changes: [],
        membersAdded: [],
        membersRemoved: [],
      }).milestone
    ).toBeNull();
  });
});
