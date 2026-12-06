import type { CoachingAnswerPayload, CoachingQuestionnaireTemplate } from "@corely/contracts";

export function validCoachingAnswers(
  template: CoachingQuestionnaireTemplate,
  answers: CoachingAnswerPayload
): boolean {
  const keys = new Set(template.questions.map((question) => question.key));
  if (Object.keys(answers).some((key) => !keys.has(key))) {
    return false;
  }
  return template.questions.every((question) => {
    const answer = answers[question.key];
    if (answer === undefined || answer === "" || (Array.isArray(answer) && answer.length === 0)) {
      return !question.required;
    }
    const allowed = new Set(question.options.map((option) => option.value));
    switch (question.type) {
      case "boolean":
        return typeof answer === "boolean";
      case "single_select":
        return typeof answer === "string" && allowed.has(answer);
      case "multi_select":
        return (
          Array.isArray(answer) &&
          answer.length <= allowed.size &&
          new Set(answer).size === answer.length &&
          answer.every((value) => typeof value === "string" && allowed.has(value))
        );
      case "short_text":
      case "long_text":
        return typeof answer === "string" && answer.trim().length > 0 && answer.length <= 8000;
    }
  });
}
