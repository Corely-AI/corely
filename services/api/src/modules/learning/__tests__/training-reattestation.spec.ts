import { describe, expect, it } from "vitest";
import {
  TrainingAssignmentSchema,
  type TrainingAssignment,
  type TrainingPath,
} from "@corely/contracts";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import {
  assignmentStatus,
  attestStep,
  compareAssignments,
  confirmCompletion,
  isOutstanding,
  isOverdue,
  matchesAssignment,
  newAssignment,
  withdraw,
} from "../domain/training-assignment";
import { countGroups, overviewGroup } from "../domain/training-overview";
import {
  isOlderVersion,
  olderVersionSteps,
  reattestationOpen,
  requestReattestation,
} from "../domain/training-reattestation";

const at = (value = "2027-01-04T09:00:00.000Z", actorUserId = "owner") => ({
  now: new Date(value),
  actorUserId,
});
const stepA = "00000000-0000-4000-8000-00000000000a";
const stepB = "00000000-0000-4000-8000-00000000000b";
const procedureA = "20000000-0000-4000-8000-000000000001";
const path = (overrides: Partial<TrainingPath> = {}): TrainingPath => ({
  id: "10000000-0000-4000-8000-000000000001",
  version: 2,
  name: "Opening shift",
  description: null,
  ownerUserId: "owner",
  status: "published",
  steps: [
    { id: stepA, kind: "procedure", procedureId: procedureA },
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
  overrides: { path?: TrainingPath; dueDate?: string | null; id?: string; staffId?: string } = {}
): TrainingAssignment =>
  newAssignment(
    {
      id: overrides.id ?? "30000000-0000-4000-8000-000000000001",
      path: overrides.path ?? path(),
      staffId: overrides.staffId ?? "staff-lena",
      dueDate: overrides.dueDate ?? null,
      language: "en",
    },
    at()
  );
const must = (value: TrainingAssignment | null): TrainingAssignment => {
  if (!value) {
    throw new Error("Expected a changed assignment");
  }
  return value;
};
/** Both steps attested: the procedure on version 1. */
const completed = (in_: TrainingPath = path(), dueDate: string | null = null) => {
  const first = must(
    attestStep(assigned({ path: in_, dueDate }), in_, { stepId: stepA, procedureVersion: 1 }, at())
  );
  return must(
    attestStep(
      first,
      in_,
      { stepId: stepB, procedureVersion: null },
      at("2027-01-05T09:00:00.000Z")
    )
  );
};
const ask = (
  record: TrainingAssignment,
  input: Partial<{ stepId: string; publishedVersion: number; dueDate: string | null }> = {},
  in_: TrainingPath = path()
) =>
  requestReattestation(
    record,
    in_,
    { stepId: stepA, publishedVersion: 2, dueDate: null, ...input },
    at("2027-02-01T09:00:00.000Z", "trainer")
  );
const code = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    return error instanceof LearningRuleViolation ? error.code : error;
  }
  return undefined;
};

describe("Completions made on an older procedure version", () => {
  it("marks a completion only when a newer version is known to be published", () => {
    expect(isOlderVersion({ procedureVersion: 1 }, 2)).toBe(true);
    expect(isOlderVersion({ procedureVersion: 2 }, 2)).toBe(false);
    // A link has no version, and a procedure the reader cannot open says nothing.
    expect(isOlderVersion({ procedureVersion: null }, 2)).toBe(false);
    expect(isOlderVersion({ procedureVersion: 1 }, undefined)).toBe(false);
    expect(isOlderVersion({ procedureVersion: 1 }, null)).toBe(false);
    expect(isOlderVersion(undefined, 2)).toBe(false);
  });

  it("lists the steps of the current path a person did on an older version", () => {
    const record = completed();
    expect(olderVersionSteps(record, path(), new Map([[procedureA, 2]]))).toHaveLength(1);
    expect(olderVersionSteps(record, path(), new Map([[procedureA, 1]]))).toEqual([]);
    expect(olderVersionSteps(record, path(), new Map())).toEqual([]);
    // A step that left the path is no longer asked about.
    const shorter = path({ steps: path().steps.slice(1) });
    expect(olderVersionSteps(record, shorter, new Map([[procedureA, 2]]))).toEqual([]);
  });

  it("reads a record stored before re-attestation existed", () => {
    const { earlierCompletions: _history, reattestation: _request, ...stored } = completed();
    expect(TrainingAssignmentSchema.parse(stored)).toMatchObject({
      earlierCompletions: [],
      reattestation: null,
    });
  });
});

describe("Asking for a changed step to be attested again", () => {
  it("reopens a completed record and keeps the earlier completion as history", () => {
    const before = completed();
    expect(before.completedAt).toBe("2027-01-05T09:00:00.000Z");
    const reopened = must(ask(before));

    expect(reopened.version).toBe(before.version + 1);
    expect(reopened.completedAt).toBeNull();
    expect(reopened.completions.map((entry) => entry.stepId)).toEqual([stepB]);
    expect(reopened.earlierCompletions).toEqual([
      {
        stepId: stepA,
        attestedByUserId: "owner",
        attestedAt: "2027-01-04T09:00:00.000Z",
        procedureVersion: 1,
        replacedAt: "2027-02-01T09:00:00.000Z",
        replacedByUserId: "trainer",
      },
    ]);
    expect(reopened.reattestation).toEqual({
      requestedAt: "2027-02-01T09:00:00.000Z",
      requestedByUserId: "trainer",
      completedBefore: "2027-01-05T09:00:00.000Z",
    });
    expect(assignmentStatus(reopened, path())).toBe("inProgress");
    expect(reattestationOpen(reopened)).toBe(true);
  });

  it("completes again once the step is attested on the new version", () => {
    const reopened = must(ask(completed()));
    const again = must(
      attestStep(
        reopened,
        path(),
        { stepId: stepA, procedureVersion: 2 },
        at("2027-02-03T09:00:00.000Z", "lena")
      )
    );
    expect(again.completedAt).toBe("2027-02-03T09:00:00.000Z");
    expect(again.completions.find((entry) => entry.stepId === stepA)?.procedureVersion).toBe(2);
    expect(again.earlierCompletions).toHaveLength(1);
    // What was asked stays on the record; it is no longer open.
    expect(again.reattestation?.completedBefore).toBe("2027-01-05T09:00:00.000Z");
    expect(reattestationOpen(again)).toBe(false);
  });

  it("asks the reviewer to confirm again", () => {
    const reviewed = path({ reviewerStaffId: "staff-rita" });
    const done = completed(reviewed);
    const confirmed = must(confirmCompletion(done, reviewed, at("2027-01-06T09:00:00.000Z")));
    expect(confirmed.completedAt).not.toBeNull();

    const reopened = must(ask(confirmed, {}, reviewed));
    expect(reopened.confirmation).toBeNull();
    const again = must(
      attestStep(reopened, reviewed, { stepId: stepA, procedureVersion: 2 }, at())
    );
    expect(assignmentStatus(again, reviewed)).toBe("awaitingConfirmation");
  });

  it("leaves alone what is not on an older version", () => {
    // Not marked as done yet, done on the current version, and withdrawn training.
    expect(ask(assigned())).toBeNull();
    expect(ask(completed(), { publishedVersion: 1 })).toBeNull();
    const open = must(attestStep(assigned(), path(), { stepId: stepA, procedureVersion: 1 }, at()));
    expect(ask(withdraw(open, path(), at()))).toBeNull();
    // Asking twice finds nothing left to reopen.
    expect(ask(must(ask(completed())))).toBeNull();
  });

  it("refuses a link step, an unknown step and a path that is not published", () => {
    expect(code(() => ask(completed(), { stepId: stepB }))).toBe("STEP_NOT_FOUND");
    expect(code(() => ask(completed(), { stepId: "00000000-0000-4000-8000-0000000000ff" }))).toBe(
      "STEP_NOT_FOUND"
    );
    expect(code(() => ask(completed(), {}, path({ status: "archived" })))).toBe(
      "PATH_NOT_PUBLISHED"
    );
  });

  it("starts a completed record without its old due date unless a new one is given", () => {
    const done = { ...completed(path(), "2027-01-10"), followUp: taskCreated };
    expect(must(ask(done))).toMatchObject({
      dueDate: null,
      followUp: { status: "none", taskId: null },
    });
    expect(must(ask(done, { dueDate: "2027-03-01" }))).toMatchObject({
      dueDate: "2027-03-01",
      followUp: { status: "none", taskId: null },
    });
  });

  it("keeps the due date and the task of training that is still open", () => {
    const open = {
      ...must(
        attestStep(
          assigned({ dueDate: "2027-03-01" }),
          path(),
          { stepId: stepA, procedureVersion: 1 },
          at()
        )
      ),
      followUp: taskCreated,
    };
    const same = must(ask(open));
    expect(same).toMatchObject({ dueDate: "2027-03-01", followUp: taskCreated });
    expect(same.reattestation?.completedBefore).toBeNull();
    // A new date replaces the old one and a new follow-up is arranged.
    expect(must(ask(open, { dueDate: "2027-04-01" }))).toMatchObject({
      dueDate: "2027-04-01",
      followUp: { status: "none", taskId: null },
    });
  });
});

const taskCreated = { status: "created" as const, taskId: "task-1" };

describe("Outstanding training and the overview groups", () => {
  const today = "2027-01-20";

  it("expects nothing of someone who has left", () => {
    const late = assigned({ dueDate: "2027-01-10" });
    expect(isOutstanding(late, path())).toBe(true);
    expect(isOverdue(late, path(), today)).toBe(true);
    expect(isOutstanding(late, path(), false)).toBe(false);
    expect(isOverdue(late, path(), today, false)).toBe(false);
    for (const filter of ["open", "overdue"] as const) {
      expect(matchesAssignment(late, path(), filter, today, false)).toBe(false);
    }
    // The record itself is kept and found under "all".
    expect(matchesAssignment(late, path(), "all", today, false)).toBe(true);
    expect(matchesAssignment(completed(), path(), "completed", today, false)).toBe(true);
  });

  it("does not list a former staff member's record as waiting for confirmation", () => {
    const reviewed = path({ reviewerStaffId: "staff-rita" });
    const done = completed(reviewed);
    expect(matchesAssignment(done, reviewed, "awaitingConfirmation", today)).toBe(true);
    expect(matchesAssignment(done, reviewed, "awaitingConfirmation", today, false)).toBe(false);
  });

  it("does not sort a former staff member's record as overdue", () => {
    const former = assigned({ id: "30000000-0000-4000-8000-000000000002", dueDate: "2027-01-05" });
    const current = assigned({ staffId: "staff-ben", dueDate: "2027-01-10" });
    const paths = new Map([[path().id, path()]]);
    const order = [former, current].sort(
      compareAssignments(today, paths, (staffId) => staffId === "staff-ben")
    );
    expect(order[0]).toBe(current);
  });

  it("puts every record of a current staff member in exactly one group", () => {
    const late = assigned({ dueDate: "2027-01-10" });
    const open = assigned({ dueDate: "2027-02-10" });
    const started = must(
      attestStep(assigned(), path(), { stepId: stepA, procedureVersion: 1 }, at())
    );
    const groups = [
      overviewGroup(late, path(), today),
      overviewGroup(open, path(), today),
      overviewGroup(started, path(), today),
      overviewGroup(completed(), path(), today),
      overviewGroup(withdraw(started, path(), at()), path(), today),
    ];
    expect(groups).toEqual(["overdue", "inProgress", "inProgress", "completed", null]);
    expect(countGroups(groups)).toEqual({ assigned: 4, completed: 1, inProgress: 2, overdue: 1 });
  });

  it("counts a reopened record as in progress again", () => {
    expect(overviewGroup(must(ask(completed())), path(), today)).toBe("inProgress");
    expect(overviewGroup(must(ask(completed(), { dueDate: "2027-01-10" })), path(), today)).toBe(
      "overdue"
    );
  });
});
