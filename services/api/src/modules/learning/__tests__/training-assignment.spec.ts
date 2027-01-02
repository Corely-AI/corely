import { describe, expect, it } from "vitest";
import type { TrainingAssignment, TrainingPath } from "@corely/contracts";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import {
  assignmentStatus,
  awaitsPerson,
  attestStep,
  compareAssignments,
  confirmCompletion,
  followUpTaskTitle,
  isOverdue,
  matchesAssignment,
  newAssignment,
  reassign,
  settleAfterPathChange,
  withdraw,
} from "../domain/training-assignment";
import { setPathReviewer } from "../domain/training-path";

const at = (value = "2027-01-04T09:00:00.000Z", actorUserId = "owner") => ({
  now: new Date(value),
  actorUserId,
});
const stepA = "00000000-0000-4000-8000-00000000000a";
const stepB = "00000000-0000-4000-8000-00000000000b";
const path = (overrides: Partial<TrainingPath> = {}): TrainingPath => ({
  id: "10000000-0000-4000-8000-000000000001",
  version: 2,
  name: "Opening shift",
  description: null,
  ownerUserId: "owner",
  status: "published",
  steps: [
    { id: stepA, kind: "procedure", procedureId: "20000000-0000-4000-8000-000000000001" },
    { id: stepB, kind: "link", title: "Handbook", url: "https://example.invalid/handbook" },
  ],
  reviewerStaffId: null,
  publishedAt: "2027-01-02T09:00:00.000Z",
  archivedAt: null,
  createdAt: "2027-01-01T09:00:00.000Z",
  updatedAt: "2027-01-02T09:00:00.000Z",
  ...overrides,
});
const assigned = (
  overrides: { path?: TrainingPath; dueDate?: string | null } = {}
): TrainingAssignment =>
  newAssignment(
    {
      id: "30000000-0000-4000-8000-000000000001",
      path: overrides.path ?? path(),
      staffId: "staff-lena",
      dueDate: overrides.dueDate ?? null,
      language: "en",
    },
    at()
  );
const code = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    return error instanceof LearningRuleViolation ? error.code : error;
  }
  return null;
};
const attest = (
  assignment: TrainingAssignment,
  stepId: string,
  on: TrainingPath = path(),
  procedureVersion: number | null = null
) => {
  const next = attestStep(assignment, on, { stepId, procedureVersion }, at(undefined, "lena"));
  if (!next) {
    throw new Error("Expected a change");
  }
  return next;
};

describe("training assignment rules", () => {
  it("assigns a published path only and copies the path's reviewer", () => {
    expect(code(() => assigned({ path: path({ status: "draft" }) }))).toBe("PATH_NOT_PUBLISHED");
    expect(code(() => assigned({ path: path({ status: "archived" }) }))).toBe("PATH_NOT_PUBLISHED");
    expect(assigned({ path: path({ reviewerStaffId: "staff-rita" }) })).toMatchObject({
      version: 1,
      reviewerStaffId: "staff-rita",
      assignedByUserId: "owner",
      completions: [],
      followUp: { status: "none", taskId: null },
    });
  });

  it("records who attested a step, when, and against which procedure version", () => {
    const next = attest(assigned(), stepA, path(), 3);
    expect(next.version).toBe(2);
    expect(next.completions).toEqual([
      {
        stepId: stepA,
        attestedByUserId: "lena",
        attestedAt: "2027-01-04T09:00:00.000Z",
        procedureVersion: 3,
      },
    ]);
    expect(assignmentStatus(next, path())).toBe("inProgress");
    expect(next.completedAt).toBeNull();
  });

  it("changes nothing when a step is attested twice", () => {
    const once = attest(assigned(), stepA);
    expect(attestStep(once, path(), { stepId: stepA, procedureVersion: 9 }, at())).toBeNull();
  });

  it("refuses a step that is not part of the path", () => {
    expect(
      code(() => attestStep(assigned(), path(), { stepId: "gone", procedureVersion: null }, at()))
    ).toBe("STEP_NOT_FOUND");
  });

  it("completes without a reviewer once every step is attested", () => {
    const done = attest(attest(assigned(), stepA), stepB);
    expect(done.completedAt).toBe("2027-01-04T09:00:00.000Z");
    expect(assignmentStatus(done, path())).toBe("completed");
  });

  it("waits for the reviewer and completes on confirmation", () => {
    const reviewed = path({ reviewerStaffId: "staff-rita" });
    const start = assigned({ path: reviewed });
    expect(code(() => confirmCompletion(start, reviewed, at()))).toBe("STEPS_OUTSTANDING");
    const attested = attest(attest(start, stepA, reviewed), stepB, reviewed);
    expect(attested.completedAt).toBeNull();
    expect(assignmentStatus(attested, reviewed)).toBe("awaitingConfirmation");

    const confirmed = confirmCompletion(attested, reviewed, at("2027-01-05T08:00:00.000Z", "rita"));
    expect(confirmed).toMatchObject({
      completedAt: "2027-01-05T08:00:00.000Z",
      confirmation: { confirmedByUserId: "rita", confirmedAt: "2027-01-05T08:00:00.000Z" },
    });
    expect(confirmed && confirmCompletion(confirmed, reviewed, at())).toBeNull();
  });

  it("refuses confirmation when the assignment has no reviewer", () => {
    expect(code(() => confirmCompletion(assigned(), path(), at()))).toBe("REVIEW_NOT_REQUIRED");
  });

  it("keeps the reviewer named at assignment when the path's reviewer changes later", () => {
    const start = assigned({ path: path({ reviewerStaffId: "staff-rita" }) });
    const changed = setPathReviewer(path({ reviewerStaffId: "staff-rita" }), "staff-omar", at());
    expect(changed?.reviewerStaffId).toBe("staff-omar");
    expect(start.reviewerStaffId).toBe("staff-rita");
  });

  it("keeps a completed record completed when a step is added to the path later", () => {
    const done = attest(attest(assigned(), stepA), stepB);
    const longer = path({
      steps: [
        ...path().steps,
        {
          id: "00000000-0000-4000-8000-00000000000c",
          kind: "link",
          title: "New",
          url: "https://example.invalid/new",
        },
      ],
    });
    expect(assignmentStatus(done, longer)).toBe("completed");
    expect(isOverdue({ ...done, dueDate: "2027-01-01" }, longer, "2027-02-01")).toBe(false);
  });

  it("does not count a completion for a step that left the path", () => {
    const one = attest(assigned(), stepA);
    const shorter = path({ steps: [path().steps[1]] });
    expect(assignmentStatus(one, shorter)).toBe("notStarted");
    expect(one.completions).toHaveLength(1);
  });

  it("completes a record when its last outstanding step leaves the path", () => {
    const one = attest(assigned(), stepB);
    const shorter = path({ steps: [path().steps[1]] });
    const now = new Date("2027-01-08T09:00:00.000Z");
    const settled = settleAfterPathChange(one, shorter, now);
    expect(settled).toMatchObject({
      completedAt: "2027-01-08T09:00:00.000Z",
      version: one.version + 1,
    });
    expect(settled && assignmentStatus(settled, path())).toBe("completed");
    expect(settled && settleAfterPathChange(settled, shorter, now)).toBeNull();
    // Unchanged: still outstanding, withdrawn, or waiting for a reviewer.
    expect(settleAfterPathChange(assigned(), shorter, now)).toBeNull();
    expect(settleAfterPathChange(withdraw(one, path(), at()), shorter, now)).toBeNull();
    const reviewed = attest(
      assigned({ path: path({ reviewerStaffId: "staff-rita" }) }),
      stepB,
      path()
    );
    expect(settleAfterPathChange(reviewed, shorter, now)).toBeNull();
  });

  it("expects something of the person only while a step is open on a published path", () => {
    const reviewed = path({ reviewerStaffId: "staff-rita" });
    const start = assigned({ path: reviewed });
    expect(awaitsPerson(start, reviewed)).toBe(true);
    expect(awaitsPerson(attest(start, stepA, reviewed), reviewed)).toBe(true);
    expect(awaitsPerson(start, path({ status: "archived" }))).toBe(false);
    const waiting = attest(attest(start, stepA, reviewed), stepB, reviewed);
    expect(awaitsPerson(waiting, reviewed)).toBe(false);
  });

  it("arranges the follow-up afresh when training is reopened with another due date", () => {
    const gone = (status: "created" | "blocked", taskId: string | null) =>
      withdraw(
        { ...assigned({ dueDate: "2027-01-10" }), followUp: { status, taskId } },
        path(),
        at()
      );
    const reopen = (current: TrainingAssignment, dueDate: string | null) =>
      reassign(current, { path: path(), dueDate, language: "en" }, at()).followUp;
    expect(reopen(gone("created", "task-1"), "2027-03-01")).toEqual({
      status: "none",
      taskId: null,
    });
    // The task for the same date still stands; a refused one is tried again.
    expect(reopen(gone("created", "task-1"), "2027-01-10").taskId).toBe("task-1");
    expect(reopen(gone("blocked", null), "2027-01-10").status).toBe("none");
  });

  it("withdraws open training, cancels a scheduled follow-up and keeps completed records", () => {
    const scheduled: TrainingAssignment = {
      ...assigned({ dueDate: "2027-02-01" }),
      followUp: { status: "scheduled", taskId: null },
    };
    const gone = withdraw(scheduled, path(), at("2027-01-06T09:00:00.000Z"));
    expect(gone).toMatchObject({
      withdrawnAt: "2027-01-06T09:00:00.000Z",
      followUp: { status: "none", taskId: null },
    });
    expect(code(() => withdraw(gone, path(), at()))).toBe("ASSIGNMENT_WITHDRAWN");
    expect(
      code(() => attestStep(gone, path(), { stepId: stepA, procedureVersion: null }, at()))
    ).toBe("ASSIGNMENT_WITHDRAWN");

    const created: TrainingAssignment = {
      ...assigned({ dueDate: "2027-01-01" }),
      followUp: { status: "created", taskId: "task-1" },
    };
    expect(withdraw(created, path(), at()).followUp).toEqual({
      status: "created",
      taskId: "task-1",
    });

    const done = attest(attest(assigned(), stepA), stepB);
    expect(code(() => withdraw(done, path(), at()))).toBe("ASSIGNMENT_COMPLETED");
  });

  it("reopens a withdrawn record instead of making a second one", () => {
    const one = attest(assigned({ dueDate: "2027-01-10" }), stepA);
    expect(code(() => reassign(one, { path: path(), dueDate: null, language: "en" }, at()))).toBe(
      "ASSIGNMENT_ACTIVE"
    );
    const gone = withdraw(one, path(), at());
    const again = reassign(
      gone,
      { path: path({ reviewerStaffId: "staff-rita" }), dueDate: "2027-03-01", language: "de" },
      at("2027-02-01T09:00:00.000Z", "colleague")
    );
    expect(again).toMatchObject({
      id: one.id,
      withdrawnAt: null,
      dueDate: "2027-03-01",
      reviewerStaffId: "staff-rita",
      assignedByUserId: "colleague",
      language: "de",
    });
    expect(again.completions).toHaveLength(1);
  });

  it("refuses attestation and confirmation on an archived path", () => {
    const archived = path({ status: "archived", reviewerStaffId: "staff-rita" });
    const start = assigned({ path: path({ reviewerStaffId: "staff-rita" }) });
    expect(
      code(() => attestStep(start, archived, { stepId: stepA, procedureVersion: null }, at()))
    ).toBe("PATH_ARCHIVED");
    expect(code(() => confirmCompletion(start, archived, at()))).toBe("PATH_ARCHIVED");
  });

  it("is overdue only while still expected: past due, open and on a published path", () => {
    const due = assigned({ dueDate: "2027-01-10" });
    expect(isOverdue(due, path(), "2027-01-10")).toBe(false);
    expect(isOverdue(due, path(), "2027-01-11")).toBe(true);
    expect(isOverdue(due, path({ status: "archived" }), "2027-01-11")).toBe(false);
    expect(isOverdue(withdraw(due, path(), at()), path(), "2027-01-11")).toBe(false);
    expect(isOverdue(assigned(), path(), "2027-01-11")).toBe(false);
  });

  it("filters by status and leaves archived paths out of open training", () => {
    const open = assigned({ dueDate: "2027-01-10" });
    expect(matchesAssignment(open, path(), "open", "2027-01-05")).toBe(true);
    expect(matchesAssignment(open, path({ status: "archived" }), "open", "2027-01-05")).toBe(false);
    expect(matchesAssignment(open, path({ status: "archived" }), "all", "2027-01-05")).toBe(true);
    expect(matchesAssignment(open, path(), "overdue", "2027-01-05")).toBe(false);
    expect(matchesAssignment(open, path(), "overdue", "2027-01-11")).toBe(true);
    expect(matchesAssignment(open, path(), "completed", "2027-01-11")).toBe(false);
    expect(matchesAssignment(withdraw(open, path(), at()), path(), "withdrawn", "2027-01-11")).toBe(
      true
    );
  });

  it("sorts overdue first, then by due date, with undated training last", () => {
    const make = (id: string, dueDate: string | null) => ({ ...assigned({ dueDate }), id });
    const paths = new Map([[path().id, path()]]);
    const sorted = [make("c", null), make("b", "2027-02-01"), make("a", "2027-01-02")].sort(
      compareAssignments("2027-01-05", paths)
    );
    expect(sorted.map((assignment) => assignment.id)).toEqual(["a", "b", "c"]);
  });

  it("titles the follow-up without naming the path or the person", () => {
    expect(followUpTaskTitle({ language: "en", dueDate: "2027-01-10" })).toBe(
      "Complete assigned training, due 2027-01-10"
    );
    expect(followUpTaskTitle({ language: "de", dueDate: "2027-01-10" })).toBe(
      "Zugewiesene Schulung abschließen, fällig am 2027-01-10"
    );
  });
});
