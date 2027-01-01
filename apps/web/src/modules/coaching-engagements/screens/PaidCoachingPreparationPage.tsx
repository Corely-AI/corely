import { useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  GetCoachingPrepFormOutputSchema,
  type CoachingPublicQuestionnaire,
} from "@corely/contracts";
import { Button, Input, Label, Textarea } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { useSessionPageTranslations } from "../translations/use-coaching-translations";

type Answer = string | boolean | string[];
type Question = CoachingPublicQuestionnaire["questions"][number];

const endpoint = (sessionId: string) =>
  defaultApiBaseUrl.replace(/\/$/, "") +
  "/coaching/public/prep-form/" +
  encodeURIComponent(sessionId);

function PreparationField({
  question,
  value,
  update,
}: {
  question: Question;
  value?: Answer;
  update: (value: Answer) => void;
}) {
  const uiCopy = useUiCopy("ui.coaching-preparation");
  const id = "prep-" + question.key;
  const textValue = typeof value === "string" ? value : "";
  const selected = Array.isArray(value) ? value : [];

  if (question.type === "multi_select") {
    return (
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{question.labelResolved}</legend>
        {question.helpTextResolved && (
          <p className="text-sm text-muted-foreground">{question.helpTextResolved}</p>
        )}
        {question.optionsResolved.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              onChange={(event) =>
                update(
                  event.target.checked
                    ? [...selected, option.value]
                    : selected.filter((item) => item !== option.value)
                )
              }
            />
            {option.labelResolved}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{question.labelResolved}</Label>
      {question.helpTextResolved && (
        <p id={id + "-help"} className="text-sm text-muted-foreground">
          {question.helpTextResolved}
        </p>
      )}
      {question.type === "long_text" ? (
        <Textarea
          id={id}
          value={textValue}
          rows={4}
          maxLength={4000}
          required={question.required}
          onChange={(event) => update(event.target.value)}
        />
      ) : question.type === "short_text" ? (
        <Input
          id={id}
          value={textValue}
          maxLength={4000}
          required={question.required}
          onChange={(event) => update(event.target.value)}
        />
      ) : (
        <select
          id={id}
          className="h-10 w-full rounded-md border bg-background px-3 text-sm"
          required={question.required}
          value={
            question.type === "boolean" && typeof value === "boolean" ? String(value) : textValue
          }
          onChange={(event) =>
            update(
              question.type === "boolean" && event.target.value !== ""
                ? event.target.value === "true"
                : event.target.value
            )
          }
        >
          <option value="">{uiCopy("choose")}</option>
          {question.type === "boolean" ? (
            <>
              <option value="true">{uiCopy("yes")}</option>
              <option value="false">{uiCopy("no")}</option>
            </>
          ) : (
            question.optionsResolved.map((option) => (
              <option key={option.value} value={option.value}>
                {option.labelResolved}
              </option>
            ))
          )}
        </select>
      )}
    </div>
  );
}

export default function PaidCoachingPreparationPage() {
  const uiCopy = useUiCopy("ui.coaching-preparation");
  const { sessionId = "", legacyToken = "" } = useParams();
  const { hash } = useLocation();
  useSessionPageTranslations(sessionId);
  const token = hash.slice(1) || legacyToken;
  const available = Boolean(sessionId && token);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const form = useQuery({
    queryKey: ["paid-coaching-preparation", sessionId, token],
    enabled: available,
    gcTime: 0,
    meta: { persist: false },
    retry: false,
    queryFn: async () => {
      const response = await fetch(endpoint(sessionId) + "/view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        throw new Error("Preparation form unavailable");
      }
      return GetCoachingPrepFormOutputSchema.parse(await response.json()).questionnaire;
    },
  });
  const submission = useMutation({
    mutationFn: async () => {
      const response = await fetch(endpoint(sessionId) + "/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, answers }),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        throw new Error("Preparation submission unavailable");
      }
    },
  });
  const requiredChoicesMissing = form.data?.questions.some((question) => {
    const value = answers[question.key];
    return (
      question.required &&
      question.type === "multi_select" &&
      (!Array.isArray(value) || value.length === 0)
    );
  });

  return (
    <main className="mx-auto min-h-screen max-w-xl px-5 py-10 sm:px-8">
      <meta name="referrer" content="no-referrer" />
      {available && form.isPending && <p role="status">{uiCopy("loading")}</p>}
      {(!available || form.isError) && <p role="alert">{uiCopy("unavailable")}</p>}
      {form.data && (
        <section>
          <h1 className="text-2xl font-semibold">{form.data.title}</h1>
          {submission.isSuccess ? (
            <p className="mt-4" role="status">
              {uiCopy("submitted")}
            </p>
          ) : (
            <form
              className="mt-6 space-y-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!requiredChoicesMissing) {
                  submission.mutate();
                }
              }}
            >
              {form.data.description && <p>{form.data.description}</p>}
              {form.data.questions.map((question) => (
                <PreparationField
                  key={question.key}
                  question={question}
                  value={answers[question.key]}
                  update={(value) =>
                    setAnswers((previous) => ({ ...previous, [question.key]: value }))
                  }
                />
              ))}
              {submission.isError && <p role="alert">{uiCopy("submission-error")}</p>}
              {requiredChoicesMissing && <p className="text-sm">{uiCopy("required-choice")}</p>}
              <Button
                className="w-full sm:w-auto"
                type="submit"
                disabled={submission.isPending || requiredChoicesMissing}
              >
                {uiCopy(submission.isPending ? "sending" : "send")}
              </Button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
