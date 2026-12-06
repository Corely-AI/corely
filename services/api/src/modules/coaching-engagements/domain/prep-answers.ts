import type { CoachingQuestion } from "@corely/contracts";

export function areCoachingAnswersValid(
  questions: CoachingQuestion[],
  answers: Record<string, unknown>
) {
  const keys = new Set(questions.map(({ key }) => key));
  return (
    Object.keys(answers).every((key) => keys.has(key)) &&
    questions.every((question) => {
      const value = answers[question.key];
      if (
        value === undefined ||
        value === null ||
        value === "" ||
        (Array.isArray(value) && !value.length)
      ) {
        return !question.required;
      }
      const options = new Set(question.options.map(({ value }) => value));
      switch (question.type) {
        case "short_text":
        case "long_text":
          return typeof value === "string" && value.trim().length > 0 && value.length <= 4000;
        case "boolean":
          return typeof value === "boolean";
        case "single_select":
          return typeof value === "string" && options.has(value);
        case "multi_select":
          return (
            Array.isArray(value) &&
            new Set(value).size === value.length &&
            value.every((item) => typeof item === "string" && options.has(item))
          );
      }
    })
  );
}
