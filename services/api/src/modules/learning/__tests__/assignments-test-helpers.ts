import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { AssignmentActor, AssignmentsFixture } from "./assignments-fixture";
import type { LearningActor, PathBody } from "./learning-fixture";

export type Actor = LearningActor | AssignmentActor;

/** Response shapes read by the tests. */
export interface ItemBody {
  id: string;
  version: number;
  path: { id: string; name: string; status: string };
  staff: { staffId: string; displayName: string; archived: boolean };
  mine: boolean;
  status: string;
  dueDate: string | null;
  overdue: boolean;
  progress: { done: number; total: number };
  reviewer: { staffId: string; displayName: string } | null;
  completedAt: string | null;
  reattestationOpen: boolean;
}
export interface DetailBody extends ItemBody {
  assignedBy: { userId: string; name: string | null };
  confirmation: { confirmedAt: string; confirmedBy: { userId: string } } | null;
  withdrawnAt: string | null;
  reattestation: {
    requestedAt: string;
    requestedBy: { userId: string };
    completedBefore: string | null;
  } | null;
  steps: {
    step: { id: string; kind: string; available?: boolean; procedureVersion?: number | null };
    done: {
      attestedAt: string;
      attestedBy: { userId: string; name: string | null };
      procedureVersion: number | null;
      olderVersion: boolean;
    } | null;
    earlier: { attestedAt: string; procedureVersion: number | null; replacedAt: string }[];
  }[];
  followUp: { status: string; taskId: string | null };
  access: { canAttest: boolean; canConfirm: boolean; canWithdraw: boolean };
}
export interface AssignBody {
  items: ItemBody[];
  created: number;
  existing: number;
}

type Sent = ReturnType<AssignmentsFixture["send"]>;
type Versioned = Pick<DetailBody, "id" | "version" | "steps">;
export interface AssignmentHelpers {
  link(title?: string, address?: string): object;
  procedure(procedureId: string): object;
  publishedPath(steps?: object[], reviewerStaffId?: string): Promise<PathBody>;
  assign(
    pathId: string,
    staffIds: string[],
    options?: { dueDate?: string | null; actor?: Actor; key?: string; language?: string }
  ): Sent;
  assigned(pathId: string, staffId: string, dueDate?: string | null): Promise<DetailBody>;
  detail(id: string, actor?: Actor): Promise<DetailBody>;
  attest(record: Versioned, stepId: string, actor: Actor): Sent;
  attestAll(record: DetailBody, actor: Actor): Promise<DetailBody>;
  command(
    action: "confirm" | "withdraw",
    record: Pick<Versioned, "id" | "version">,
    actor?: Actor
  ): Sent;
}

/** Request helpers shared by the assignment suites. */
export function assignmentHelpers(fixture: () => AssignmentsFixture): AssignmentHelpers {
  const link = (title = "Staff handbook", address = "https://example.invalid/handbook") => ({
    kind: "link",
    title,
    url: address,
  });
  const procedure = (procedureId: string) => ({ kind: "procedure", procedureId });

  /** A published path; with `reviewerStaffId` it names a reviewer before publication. */
  async function publishedPath(steps: object[] = [link()], reviewerStaffId?: string) {
    const f = fixture();
    const created = await f.send("post", "/paths", {
      body: { name: `Opening shift ${randomUUID().slice(0, 8)}`, steps },
    });
    expect(created.status).toBe(201);
    let path = created.body as PathBody;
    if (reviewerStaffId) {
      const named = await f.send("post", `/paths/${path.id}/reviewer`, {
        body: { version: path.version, reviewerStaffId },
      });
      expect(named.status).toBe(201);
      path = named.body as PathBody;
    }
    const published = await f.send("post", `/paths/${path.id}/publish`, {
      body: { version: path.version },
    });
    expect(published.status).toBe(201);
    return published.body as PathBody;
  }

  function assign(
    pathId: string,
    staffIds: string[],
    options: { dueDate?: string | null; actor?: Actor; key?: string; language?: string } = {}
  ) {
    const { actor, key, ...body } = options;
    return fixture().send("post", "/assignments", {
      actor,
      key,
      body: { pathId, staffIds, ...body },
    });
  }
  /** Assigns to one person and returns the record as the owner sees it. */
  async function assigned(pathId: string, staffId: string, dueDate: string | null = null) {
    const response = await assign(pathId, [staffId], { dueDate });
    expect(response.status).toBe(201);
    return detail((response.body as AssignBody).items[0].id);
  }
  async function detail(id: string, actor: Actor = "owner") {
    const response = await fixture().send("get", `/assignments/${id}`, { actor });
    expect(response.status).toBe(200);
    return response.body as DetailBody;
  }
  /** Attests the step at the record and procedure version the given view shows. */
  const attest = (record: Versioned, stepId: string, actor: Actor) =>
    fixture().send("post", `/assignments/${record.id}/steps/${stepId}/attest`, {
      actor,
      body: {
        version: record.version,
        procedureVersion:
          record.steps.find(({ step }) => step.id === stepId)?.step.procedureVersion ?? null,
      },
    });
  /** Attests every step as the given actor and returns the latest view. */
  async function attestAll(record: DetailBody, actor: Actor) {
    let current = record;
    for (const { step } of record.steps) {
      const response = await attest(current, step.id, actor);
      expect(response.status).toBe(201);
      current = response.body as DetailBody;
    }
    return current;
  }
  const command = (
    action: "confirm" | "withdraw",
    record: Pick<Versioned, "id" | "version">,
    actor: Actor = "owner"
  ) =>
    fixture().send("post", `/assignments/${record.id}/${action}`, {
      actor,
      body: { version: record.version },
    });

  return { link, procedure, publishedPath, assign, assigned, detail, attest, attestAll, command };
}
