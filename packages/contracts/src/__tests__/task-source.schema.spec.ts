import { describe, expect, it } from "vitest";
import {
  CreateTaskFollowUpSchema,
  TaskContextSchema,
  TaskSourceKindSchema,
  TaskSourceSchema,
  milestoneTaskSourceId,
  parseMilestoneTaskSourceId,
} from "../index";

const initiativeId = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const milestoneId = "11111111-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

describe("task source contract", () => {
  it("still accepts every source saved before milestones existed", () => {
    const earlier = ["booking", "request", "procedure", "equipment"] as const;
    expect(TaskSourceKindSchema.options.slice(0, earlier.length)).toEqual(earlier);
    for (const kind of earlier) {
      expect(TaskSourceSchema.parse({ kind, id: "record-1" })).toEqual({ kind, id: "record-1" });
      expect(
        CreateTaskFollowUpSchema.parse({
          task: { title: "Follow up", ownerStaffId: milestoneId },
          source: { kind, id: "record_1" },
        }).source.kind
      ).toBe(kind);
    }
    const context = {
      comments: [],
      files: [],
      sources: [
        { kind: "booking", id: "record-1", status: "available" },
        { kind: "equipment", status: "unavailable" },
      ],
    };
    expect(TaskContextSchema.parse(context)).toEqual(context);
  });

  it("names a milestone by both ids within the existing id format", () => {
    const id = milestoneTaskSourceId(initiativeId, milestoneId);
    expect(TaskSourceSchema.parse({ kind: "milestone", id }).id).toBe(id);
    expect(parseMilestoneTaskSourceId(id)).toEqual({ initiativeId, milestoneId });
    for (const invalid of ["", initiativeId, `${id}_x`, `${initiativeId}_`, `x_${milestoneId}`]) {
      expect(parseMilestoneTaskSourceId(invalid)).toBeNull();
    }
    expect(TaskSourceSchema.safeParse({ kind: "project", id }).success).toBe(false);
  });
});
