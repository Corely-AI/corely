const getLocalizedValue = (
  value: Record<string, string> | null | undefined,
  localeDefault: string
) => {
  if (!value) {
    return "";
  }
  return value[localeDefault] ?? value.en ?? Object.values(value)[0] ?? "";
};

export const templateToQuestionText = (
  template: { questions?: Array<{ label?: Record<string, string> }> } | null | undefined,
  localeDefault: string
) =>
  (template?.questions ?? [])
    .map((question) => getLocalizedValue(question.label, localeDefault))
    .filter(Boolean)
    .join("\n");

export const toQuestionnaireTemplate = (
  title: string,
  localeDefault: string,
  text: string | undefined
) => {
  const questions = (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (!questions.length) {
    return null;
  }

  return {
    title: { [localeDefault]: title },
    questions: questions.map((label, index) => ({
      key: `${title.toLowerCase().replace(/\s+/g, "-")}-${index + 1}`,
      label: { [localeDefault]: label },
      type: "long_text" as const,
      required: true,
      options: [],
    })),
  };
};
