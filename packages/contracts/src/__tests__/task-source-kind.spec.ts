import { describe, expect, it } from "vitest";
import {
  CreateTaskFollowUpSchema,
  TaskContextSchema,
  TaskSourceKindSchema,
  TaskSourceSchema,
} from "../tasks/task-context.schema";

describe("task source kinds", () => {
  const earlier = ["booking", "request", "procedure", "equipment"] as const;

  it("still accepts every kind that existed before meetings were added", () => {
    for (const kind of earlier) {
      expect(TaskSourceSchema.parse({ kind, id: "rec_1" })).toEqual({ kind, id: "rec_1" });
    }
    // The order of the earlier values is part of what clients may rely on.
    expect(TaskSourceKindSchema.options.slice(0, earlier.length)).toEqual([...earlier]);
  });

  it("adds the meeting kind without changing the shape of a source", () => {
    expect(TaskSourceKindSchema.options).toEqual([...earlier, "meeting"]);
    const source = { kind: "meeting", id: "6f1c1d1e-3c1b-4d55-9f5e-2b8a2f1f0c11" };
    expect(TaskSourceSchema.parse(source)).toEqual(source);
    expect(() => TaskSourceSchema.parse({ ...source, title: "Weekly" })).toThrow();
    expect(() => TaskSourceSchema.parse({ kind: "appointment", id: "x" })).toThrow();
  });

  it("reads a stored task context written before the new kind existed", () => {
    const stored = {
      comments: [],
      files: [],
      sources: [
        { kind: "equipment", id: "eq-1", status: "available" },
        { kind: "booking", status: "unavailable" },
      ],
    };
    expect(TaskContextSchema.parse(stored)).toEqual(stored);
    expect(
      TaskContextSchema.parse({
        ...stored,
        sources: [...stored.sources, { kind: "meeting", status: "unavailable" }],
      }).sources
    ).toHaveLength(3);
  });

  it("creates a follow-up from a meeting with the unchanged task input", () => {
    const parsed = CreateTaskFollowUpSchema.parse({
      task: { title: "Book the temp", ownerStaffId: "6f1c1d1e-3c1b-4d55-9f5e-2b8a2f1f0c11" },
      source: { kind: "meeting", id: "m-1" },
    });
    expect(parsed.task.dueAt).toBeNull();
    expect(parsed.source.kind).toBe("meeting");
  });
});
