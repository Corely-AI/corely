import { describe, expect, it } from "vitest";
import type { CoachingQuestion } from "@corely/contracts";
import { areCoachingAnswersValid } from "./prep-answers";

const questions: CoachingQuestion[] = [
  { key: "goal", label: { en: "Your goal" }, type: "long_text", required: true, options: [] },
  { key: "returning", label: { en: "Returning" }, type: "boolean", required: true, options: [] },
  {
    key: "topics",
    label: { en: "Topics" },
    type: "multi_select",
    required: false,
    options: [{ value: "work", label: { en: "Work" } }],
  },
];

describe("coaching prep answers", () => {
  it("accepts the configured questions and false as a required answer", () => {
    expect(areCoachingAnswersValid(questions, { goal: "Practice", returning: false })).toBe(true);
    expect(
      areCoachingAnswersValid(questions, { goal: "Practice", returning: true, topics: ["work"] })
    ).toBe(true);
  });

  it("rejects unknown, missing, oversized or unconfigured values", () => {
    expect(areCoachingAnswersValid(questions, { goal: " ", returning: false })).toBe(false);
    expect(areCoachingAnswersValid(questions, { goal: "Practice" })).toBe(false);
    expect(
      areCoachingAnswersValid(questions, { goal: "Practice", returning: false, extra: true })
    ).toBe(false);
    expect(areCoachingAnswersValid(questions, { goal: "A".repeat(4001), returning: false })).toBe(
      false
    );
    expect(
      areCoachingAnswersValid(questions, { goal: "Practice", returning: false, topics: ["other"] })
    ).toBe(false);
  });
});
