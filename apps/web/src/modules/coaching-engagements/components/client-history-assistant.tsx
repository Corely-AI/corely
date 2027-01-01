import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  CoachingHistoryAnswerSchema,
  type CoachingHistoryAnswer,
  type CoachingHistorySource,
} from "@corely/contracts";
import { Button, Label, Textarea } from "@corely/ui";

/** Lets a client ask about their own sessions and answers in this engagement. */
export function ClientHistoryAssistant({ ask }: { ask: (question: string) => Promise<unknown> }) {
  const { t } = useTranslation();
  const id = useId();
  const [question, setQuestion] = useState("");
  const answer = useMutation({
    mutationFn: async () => CoachingHistoryAnswerSchema.parse(await ask(question.trim())),
  });
  return (
    <section className="mt-10 space-y-4 border-t pt-8" aria-labelledby={id + "-title"}>
      <h2 id={id + "-title"} className="text-xl font-semibold">
        {t("coachingDocuments.assistant.title")}
      </h2>
      <p id={id + "-notice"} className="text-sm text-muted-foreground">
        {t("coachingDocuments.assistant.notice")}
      </p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!answer.isPending) {
            answer.mutate();
          }
        }}
      >
        <Label htmlFor={id + "-question"}>{t("coachingDocuments.assistant.question")}</Label>
        <Textarea
          id={id + "-question"}
          aria-describedby={id + "-notice"}
          required
          minLength={3}
          maxLength={500}
          rows={3}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <Button type="submit" disabled={answer.isPending || question.trim().length < 3}>
          {t(
            answer.isPending
              ? "coachingDocuments.assistant.asking"
              : "coachingDocuments.assistant.ask"
          )}
        </Button>
      </form>
      <div aria-live="polite">
        {answer.isError && <p>{t("coachingDocuments.assistant.unavailable")}</p>}
        {answer.data && !answer.isPending && <Answer answer={answer.data} />}
      </div>
    </section>
  );
}

function Answer({ answer }: { answer: CoachingHistoryAnswer }) {
  const { t, i18n } = useTranslation();
  if (answer.status !== "answered") {
    return <p>{t(`coachingDocuments.assistant.${answer.status}`)}</p>;
  }
  const label = ({ kind, sequenceNo, sessionAt }: CoachingHistorySource) =>
    t(`coachingDocuments.assistant.sources.${kind}`, {
      number: sequenceNo,
      date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
        new Date(sessionAt)
      ),
    });
  return (
    <div className="space-y-3 rounded-md border p-4">
      <p className="whitespace-pre-wrap break-words">{answer.answer}</p>
      <div className="text-sm text-muted-foreground">
        <p className="font-medium">{t("coachingDocuments.assistant.basedOn")}</p>
        <ul className="list-disc pl-5">
          {answer.sources.map((source) => (
            <li key={source.kind + source.sequenceNo}>{label(source)}</li>
          ))}
        </ul>
      </div>
      {answer.omittedRecords > 0 && (
        <p className="text-sm">{t("coachingDocuments.assistant.truncated")}</p>
      )}
      <p className="text-sm text-muted-foreground">{t("coachingDocuments.assistant.check")}</p>
    </div>
  );
}
