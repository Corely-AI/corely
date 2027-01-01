import type { CoachingAnswerPayload, CoachingQuestion } from "@corely/contracts";

export type ReadableAnswer = { question: string; answer: string };

const readableText = (label: Record<string, string> | undefined, fallback: string) =>
  label?.en ?? Object.values(label ?? {})[0] ?? fallback;

/** Questionnaire answers as the client saw them, in full Unicode. */
export function readableAnswers(
  questions: CoachingQuestion[],
  answers: CoachingAnswerPayload
): ReadableAnswer[] {
  return questions.flatMap(({ key, label, options }) => {
    const value = answers[key];
    const values = (Array.isArray(value) ? value : [value]).filter(
      (item) => item !== undefined && item !== null && item !== ""
    );
    if (!values.length) {
      return [];
    }
    const answer = values
      .map((item) => {
        if (typeof item === "boolean") {
          return item ? "Yes" : "No";
        }
        const option = options.find((candidate) => candidate.value === item);
        return option ? readableText(option.label, option.value) : String(item);
      })
      .join(", ");
    return [{ question: readableText(label, key), answer }];
  });
}
