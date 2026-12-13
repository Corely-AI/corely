import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import type { KnowledgeCitation, PostSupportMessage } from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import { fill, formatInstant, type HelpdeskCopy } from "./helpdesk-copy";

/** Draft text is composed only from the cited procedures: titles and verbatim quotes. */
export function draftFromCitations(t: HelpdeskCopy, citations: KnowledgeCitation[]): string {
  return citations
    .map((source) => fill(t.draftTemplate, { title: source.title, quote: source.quote }))
    .join("\n\n");
}

/**
 * "Draft from Knowledge": asks for citations from published procedures and offers to put a
 * draft into the composer. It never posts; the agent reviews and presses Send.
 */
export function TicketDraftPanel({
  t,
  locale,
  client,
  ticketId,
  onInsert,
  knowledgeBasePath = "/knowledge",
}: {
  t: HelpdeskCopy;
  locale: string;
  client: HelpdeskClient;
  ticketId: string;
  onInsert: (text: string, sources: NonNullable<PostSupportMessage["draftSources"]>) => boolean;
  knowledgeBasePath?: string;
}) {
  const [inserted, setInserted] = useState<"inserted" | "tooLong" | "">("");
  const draft = useMutation({
    mutationFn: () => client.draft(ticketId),
    gcTime: 0,
    networkMode: "always",
    meta: { persist: false },
  });
  const result = draft.data;
  const status =
    draft.isError || result?.status === "unavailable"
      ? t.draftUnavailable
      : result?.status === "insufficient"
        ? t.draftInsufficient
        : result?.status === "source-changed"
          ? t.draftChanged
          : inserted === "tooLong"
            ? t.draftTooLong
            : inserted === "inserted"
              ? t.draftInserted
              : "";

  return (
    <section
      aria-labelledby="support-draft"
      className="space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="support-draft" className="text-lg font-semibold">
        {t.draftTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{t.draftIntro}</p>
      <Button
        variant="outline"
        disabled={draft.isPending}
        onClick={() => {
          setInserted("");
          draft.mutate();
        }}
      >
        {result || draft.isError ? t.draftAgain : t.draftAction}
      </Button>
      {draft.isPending && <LoadingSkeleton label={t.draftChecking} variant="list" />}
      <p role="status" className="text-sm">
        {!draft.isPending && status}
      </p>
      {!draft.isPending && result?.status === "drafted" && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t.draftChecked}{" "}
            <time dateTime={result.checkedAt}>{formatInstant(result.checkedAt, locale)}</time>
          </p>
          {result.suggestedCategory && (
            <div className="text-sm">
              {t.suggestedCategory}{" "}
              <Badge variant="outline">{t.category[result.suggestedCategory]}</Badge>
              <span className="block text-xs text-muted-foreground">{t.suggestedCategoryNote}</span>
            </div>
          )}
          <ul className="divide-y divide-border rounded-md border border-border">
            {result.citations.map((source) => (
              <li key={JSON.stringify([source.id, source.quote])} className="space-y-2 p-3">
                <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm">
                  {source.quote}
                </blockquote>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Link
                    to={`${knowledgeBasePath}/published/${source.id}`}
                    className="break-words text-primary underline"
                  >
                    {source.title}
                  </Link>
                  <span className="text-muted-foreground">
                    {t.procedureVersion} {source.version}
                  </span>
                  {source.reviewOverdue && <Badge variant="outline">{t.reviewOverdue}</Badge>}
                </div>
              </li>
            ))}
          </ul>
          <Button
            onClick={() => {
              const sources = result.citations.map(({ id, version }) => ({ id, version }));
              setInserted(
                onInsert(draftFromCitations(t, result.citations), sources) ? "inserted" : "tooLong"
              );
            }}
          >
            {t.draftInsert}
          </Button>
        </div>
      )}
    </section>
  );
}
