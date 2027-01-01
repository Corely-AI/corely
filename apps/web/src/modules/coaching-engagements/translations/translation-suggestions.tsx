import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  keepsTranslationPlaceholders,
  type CoachingTranslationSuggestion,
  type CorelyLocale,
} from "@corely/contracts";
import { Button, Label, Textarea } from "@corely/ui";
import { coachingApi } from "@/lib/coaching-api";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import type { TranslationEntry } from "./use-translation-entries";

interface TranslationSuggestionsProps {
  locale: CorelyLocale;
  entries: TranslationEntry[];
  suggestions: CoachingTranslationSuggestion[];
  canReview: boolean;
  onReviewed: () => Promise<unknown>;
}

export function TranslationSuggestions({
  entries,
  suggestions,
  ...review
}: TranslationSuggestionsProps) {
  const copy = useUiCopy("ui.coaching-translations");
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  return (
    <section className="space-y-3" aria-labelledby="translation-suggestions">
      <h2 id="translation-suggestions" className="text-lg font-semibold">
        {copy("waiting-title")}
      </h2>
      {suggestions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy("waiting-empty")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {suggestions.map((suggestion) => (
            <SuggestionRow
              key={suggestion.id}
              suggestion={suggestion}
              entry={byKey.get(suggestion.key)}
              {...review}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function SuggestionRow({
  suggestion,
  entry,
  locale,
  canReview,
  onReviewed,
}: Omit<TranslationSuggestionsProps, "entries" | "suggestions"> & {
  suggestion: CoachingTranslationSuggestion;
  entry?: TranslationEntry;
}) {
  const copy = useUiCopy("ui.coaching-translations");
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState(suggestion.text);
  const review = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      coachingApi.reviewTranslation(
        locale,
        suggestion.id,
        decision === "approve" && entry
          ? { decision: "approve", source: entry.source, text: text.trim() }
          : { decision: "reject" }
      ),
    onSuccess: onReviewed,
  });
  const keepsPlaceholders =
    !entry || !text.trim() || keepsTranslationPlaceholders(entry.source, text);
  const author =
    suggestion.contributorName ?? copy(suggestion.origin === "member" ? "by-member" : "by-guest");

  return (
    <li className="space-y-3 p-4">
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <p lang="en" className="break-words">
          {entry?.source ?? copy("text-removed")}
        </p>
        <p lang={locale} className="break-words text-muted-foreground">
          {entry?.current ?? copy("no-translation")}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={id}>{t("ui.coaching-translations.suggested-by", { name: author })}</Label>
        <Textarea
          id={id}
          lang={locale}
          rows={2}
          maxLength={2000}
          readOnly={!canReview}
          value={text}
          aria-invalid={!keepsPlaceholders}
          aria-describedby={keepsPlaceholders ? undefined : id + "-error"}
          onChange={(event) => setText(event.target.value)}
        />
        {!keepsPlaceholders && (
          <p id={id + "-error"} className="text-sm text-destructive">
            {copy("placeholder-error")}
          </p>
        )}
      </div>
      {review.isError && (
        <p role="alert" className="text-sm text-destructive">
          {normalizeError(review.error).status === 404
            ? copy("already-reviewed")
            : copy("save-error")}
        </p>
      )}
      {canReview && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={review.isPending || !entry || !text.trim() || !keepsPlaceholders}
            onClick={() => review.mutate("approve")}
          >
            {copy("approve")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={review.isPending}
            onClick={() => review.mutate("reject")}
          >
            {copy("reject")}
          </Button>
        </div>
      )}
    </li>
  );
}
