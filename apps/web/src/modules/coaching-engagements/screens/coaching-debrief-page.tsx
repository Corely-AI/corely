import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  GetCoachingDebriefFormOutputSchema,
  type CoachingPublicQuestionnaire,
} from "@corely/contracts";
import { Button, Input, LoadingSkeleton, Textarea } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { useSessionPageTranslations } from "../translations/use-coaching-translations";

type Question = CoachingPublicQuestionnaire["questions"][number];

export default function CoachingDebriefPage() {
  const { t } = useTranslation();
  const { sessionId } = useParams();
  useSessionPageTranslations(sessionId);
  const { hash } = useLocation();
  const token = hash.slice(1);
  const [submitted, setSubmitted] = useState(false);
  const [missingChoices, setMissingChoices] = useState<string[]>([]);
  const path =
    defaultApiBaseUrl.replace(/\/$/, "") +
    "/coaching/public/debrief-form/" +
    encodeURIComponent(sessionId ?? "");
  const available = Boolean(sessionId) && /^[a-zA-Z0-9_-]+$/.test(token);
  const form = useQuery({
    queryKey: ["coaching-debrief", sessionId, token],
    queryFn: async ({ signal }) => {
      const response = await fetch(path + "/view", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
        signal,
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        throw new Error("Debrief unavailable");
      }
      return GetCoachingDebriefFormOutputSchema.parse(await response.json()).questionnaire;
    },
    enabled: available,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    meta: { persist: false },
  });
  const send = useMutation({
    mutationFn: async ({ data, questions }: { data: FormData; questions: Question[] }) => {
      const answers = Object.fromEntries(
        questions.map((question) => {
          const values = data.getAll(question.key);
          const value = values[0] ?? "";
          return [
            question.key,
            question.type === "multi_select"
              ? values
              : question.type === "boolean" && value !== ""
                ? value === "true"
                : value,
          ];
        })
      );
      const response = await fetch(path + "/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, answers }),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        throw new Error("Debrief submission failed");
      }
    },
    onSuccess: () => setSubmitted(true),
  });

  return (
    <main className="mx-auto max-w-xl space-y-4 p-5 sm:py-12">
      {submitted ? (
        <p role="status">{t("crm.coaching.debrief.thankYou")}</p>
      ) : !available || form.isError ? (
        <p role="alert">{t("crm.coaching.debrief.unavailable")}</p>
      ) : form.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : (
        <>
          <h1 className="text-h1">{form.data.title}</h1>
          {form.data.description && <p>{form.data.description}</p>}
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (send.isPending) {
                return;
              }
              const data = new FormData(event.currentTarget);
              const missing = form.data.questions
                .filter(
                  (question) =>
                    question.type === "multi_select" && question.required && !data.has(question.key)
                )
                .map((question) => question.key);
              setMissingChoices(missing);
              if (!missing.length) {
                send.mutate({ data, questions: form.data.questions });
              }
            }}
          >
            {form.data.questions.map((question) => (
              <QuestionField
                key={question.key}
                question={question}
                missingChoice={missingChoices.includes(question.key)}
                onChoice={() =>
                  setMissingChoices((missing) => missing.filter((key) => key !== question.key))
                }
              />
            ))}
            {send.isError && <p role="alert">{t("common.error")}</p>}
            <Button type="submit" disabled={send.isPending}>
              {t("crm.coaching.debrief.send")}
            </Button>
          </form>
        </>
      )}
    </main>
  );
}

function QuestionField({
  question,
  missingChoice,
  onChoice,
}: {
  question: Question;
  missingChoice: boolean;
  onChoice: () => void;
}) {
  const { t } = useTranslation();
  const choiceErrorId = useId();
  const field = { name: question.key, required: question.required };
  if (question.type === "multi_select") {
    return (
      <fieldset
        className="space-y-2"
        aria-invalid={missingChoice || undefined}
        aria-describedby={missingChoice ? choiceErrorId : undefined}
      >
        <legend>{question.labelResolved}</legend>
        {question.helpTextResolved && (
          <p className="text-sm text-muted-foreground">{question.helpTextResolved}</p>
        )}
        {question.optionsResolved.map((option) => (
          <label key={option.value} className="flex items-center gap-2">
            <input
              type="checkbox"
              name={question.key}
              value={option.value}
              onChange={(event) => {
                if (event.currentTarget.checked) {
                  onChoice();
                }
              }}
            />
            {option.labelResolved}
          </label>
        ))}
        {missingChoice && (
          <p role="alert" id={choiceErrorId}>
            {t("crm.coaching.debrief.chooseAtLeastOne")}
          </p>
        )}
      </fieldset>
    );
  }
  return (
    <label className="flex flex-col gap-2">
      {question.labelResolved}
      {question.helpTextResolved && (
        <span className="text-sm text-muted-foreground">{question.helpTextResolved}</span>
      )}
      {question.type === "long_text" ? (
        <Textarea {...field} maxLength={8000} />
      ) : question.type === "short_text" ? (
        <Input {...field} maxLength={8000} />
      ) : (
        <select className="w-full rounded-md border bg-background p-2" {...field}>
          <option value="">{t("crm.coaching.debrief.choose")}</option>
          {question.type === "boolean" ? (
            <>
              <option value="true">{t("crm.coaching.debrief.yes")}</option>
              <option value="false">{t("crm.coaching.debrief.no")}</option>
            </>
          ) : (
            question.optionsResolved.map((option) => (
              <option value={option.value} key={option.value}>
                {option.labelResolved}
              </option>
            ))
          )}
        </select>
      )}
    </label>
  );
}
