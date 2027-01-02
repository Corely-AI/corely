import { describe, expect, it } from "vitest";
import type { TrainingPath, TrainingPathStepInput } from "@corely/contracts";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import {
  archivePath,
  createPath,
  matchesPath,
  publishPath,
  resolveSteps,
  updatePath,
} from "../domain/training-path";

const procedureA = "11111111-1111-4111-8111-111111111111";
const procedureB = "22222222-2222-4222-8222-222222222222";
let counter = 0;
const context = (actorUserId = "owner") => ({
  now: new Date("2027-01-04T09:00:00.000Z"),
  actorUserId,
  newId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
});
const link = (url = "https://example.invalid/handbook"): TrainingPathStepInput => ({
  kind: "link",
  title: "Handbook",
  url,
});
const procedure = (procedureId = procedureA): TrainingPathStepInput => ({
  kind: "procedure",
  procedureId,
});
const draft = (steps: TrainingPathStepInput[] = [procedure(), link()]): TrainingPath =>
  createPath({ name: "Opening shift", description: null, steps }, context()).path;
const fields = (path: TrainingPath) => ({
  name: path.name,
  description: path.description,
  ownerUserId: path.ownerUserId,
  steps: path.steps,
});
const code = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    return error instanceof LearningRuleViolation ? error.code : error;
  }
  return null;
};

describe("training path rules", () => {
  it("creates a draft owned by its author and reports the procedures it refers to", () => {
    const change = createPath(
      { name: "Opening shift", description: "First week", steps: [procedure(), link()] },
      context("ada")
    );
    expect(change.path).toMatchObject({
      version: 1,
      status: "draft",
      ownerUserId: "ada",
      publishedAt: null,
      archivedAt: null,
    });
    expect(change.path.steps.map((step) => step.kind)).toEqual(["procedure", "link"]);
    expect(change.addedProcedureIds).toEqual([procedureA]);
  });

  it("keeps step ids, allows reordering and a new link title, and refuses swapped material", () => {
    const path = draft();
    const [first, second] = path.steps;
    const reordered = resolveSteps(
      path.steps,
      [{ ...second, title: "Staff handbook" } as TrainingPathStepInput, first],
      context().newId
    );
    expect(reordered.map((step) => step.id)).toEqual([second.id, first.id]);
    expect(reordered[0]).toMatchObject({ title: "Staff handbook" });

    expect(
      code(() => resolveSteps(path.steps, [{ ...first, procedureId: procedureB }], context().newId))
    ).toBe("STEP_CHANGED");
    expect(
      code(() =>
        resolveSteps(
          path.steps,
          [{ ...second, url: "https://example.invalid/other" } as TrainingPathStepInput],
          context().newId
        )
      )
    ).toBe("STEP_CHANGED");
    expect(
      code(() =>
        resolveSteps(
          path.steps,
          [{ id: "99999999-9999-4999-8999-999999999999", ...procedure(procedureB) }],
          context().newId
        )
      )
    ).toBe("STEP_NOT_FOUND");
  });

  it("refuses the same procedure, link or step twice", () => {
    expect(code(() => draft([procedure(), procedure()]))).toBe("DUPLICATE_STEP");
    expect(code(() => draft([link(), { ...link(), title: "Again" }]))).toBe("DUPLICATE_STEP");
    const path = draft();
    expect(
      code(() => resolveSteps(path.steps, [path.steps[0], path.steps[0]], context().newId))
    ).toBe("DUPLICATE_STEP");
  });

  it("changes nothing for an identical update and names only the changed fields", () => {
    const path = draft();
    expect(updatePath(path, fields(path), context())).toBeNull();
    const change = updatePath(
      path,
      { ...fields(path), name: "Closing shift", steps: [...path.steps, procedure(procedureB)] },
      context()
    );
    expect(change?.changedFields).toEqual(["name", "steps"]);
    expect(change?.addedProcedureIds).toEqual([procedureB]);
    expect(change?.path).toMatchObject({ version: 2, name: "Closing shift", status: "draft" });
  });

  it("lets the person making the change take a path over, and nobody else receive it", () => {
    const path = draft();
    expect(
      updatePath(path, { ...fields(path), ownerUserId: "grace" }, context("grace"))?.path
    ).toMatchObject({ ownerUserId: "grace" });
    expect(
      code(() => updatePath(path, { ...fields(path), ownerUserId: "linus" }, context("grace")))
    ).toBe("OWNER_NOT_ALLOWED");
  });

  it("publishes a draft with steps once, and keeps a published path from losing every step", () => {
    expect(code(() => publishPath(draft([]), context()))).toBe("PATH_NEEDS_STEP");
    const published = publishPath(draft(), context());
    expect(published).toMatchObject({
      version: 2,
      status: "published",
      publishedAt: "2027-01-04T09:00:00.000Z",
    });
    expect(code(() => publishPath(published, context()))).toBe("PATH_NOT_DRAFT");
    expect(code(() => updatePath(published, { ...fields(published), steps: [] }, context()))).toBe(
      "PATH_NEEDS_STEP"
    );
    expect(
      updatePath(published, { ...fields(published), steps: [published.steps[1]] }, context())?.path
        .status
    ).toBe("published");
  });

  it("archives without deleting and then refuses every change", () => {
    const archived = archivePath(publishPath(draft(), context()), context());
    expect(archived).toMatchObject({ status: "archived", version: 3 });
    expect(archived.steps).toHaveLength(2);
    expect(archived.publishedAt).not.toBeNull();
    for (const action of [
      () => archivePath(archived, context()),
      () => publishPath(archived, context()),
      () => updatePath(archived, { ...fields(archived), name: "Renamed" }, context()),
    ]) {
      expect(code(action)).toBe("PATH_ARCHIVED");
    }
  });

  it("filters by status and by text in the name or description", () => {
    const path = { ...draft(), description: "First week on the floor" };
    const archived = archivePath(path, context());
    expect(matchesPath(path, { status: "current" })).toBe(true);
    expect(matchesPath(archived, { status: "current" })).toBe(false);
    expect(matchesPath(archived, { status: "all" })).toBe(true);
    expect(matchesPath(path, { status: "published" })).toBe(false);
    expect(matchesPath(path, { status: "draft", q: "OPENING" })).toBe(true);
    expect(matchesPath(path, { status: "draft", q: "floor" })).toBe(true);
    expect(matchesPath(path, { status: "draft", q: "payroll" })).toBe(false);
  });
});
