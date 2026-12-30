import { useState } from "react";
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  resolveCorelyLocale,
  type CustomerSupportReviewCommand,
  type CustomerSupportReviewView,
} from "@corely/contracts";
import { Button, Label, Textarea } from "@corely/ui";
import { customerSupportKeys, type CustomerSupportClient } from "./customer-support-client";
import { formatInstant } from "./helpdesk-copy";
import copy from "./locales/customer-support-review-copy.json";

export function customerProposalCopy(locale: string) {
  return copy[resolveCorelyLocale(locale) as keyof typeof copy] ?? copy.en;
}

export function CustomerSupportProposal({
  client,
  scope,
  id,
  locale,
  version,
  canSend,
  ccOverride,
  query,
  onConfirm,
}: {
  client: CustomerSupportClient;
  scope: string;
  id: string;
  locale: string;
  version: number;
  canSend: boolean;
  ccOverride?: string[];
  query: UseQueryResult<CustomerSupportReviewView>;
  onConfirm: (body: string, revision: number) => void;
}) {
  const t = customerProposalCopy(locale);
  const cache = useQueryClient();
  const key = customerSupportKeys.review(scope, id);
  const [draft, setDraft] = useState<{ body: string; revision: number }>();
  const [instructions, setInstructions] = useState("");
  const [notice, setNotice] = useState("");
  const update = useMutation({
    mutationFn: (command: CustomerSupportReviewCommand) => client.reviewCommand(id, command),
    onSuccess: async (_result, command) => {
      if (command.action === "edit") {
        setDraft(undefined);
      } else if (command.action === "return") {
        setInstructions("");
      }
      setNotice(t.applied);
      await cache.invalidateQueries({ queryKey: key });
    },
    onError: () => {
      void cache.invalidateQueries({ queryKey: key });
    },
  });
  if (query.isError) {
    return <p role="status">{t.failure}</p>;
  }
  if (!query.data?.canReview || (!query.data.submissionsEnabled && !query.data.review)) {
    return null;
  }
  const { review, stale, retired, ticketVersion } = query.data;
  if (!review) {
    return (
      <section aria-label={t.title} className="space-y-2 border-b pb-4">
        <h3 className="font-semibold">{t.title}</h3>
        <p className="text-sm">{t.empty}</p>
      </section>
    );
  }
  const { proposal, revision, state } = review;
  const savedBody = proposal.editedBody ?? proposal.originalBody;
  const body = draft?.body ?? savedBody ?? "";
  const current = version === ticketVersion;
  const hasNewerEdit = draft !== undefined && draft.revision !== revision;
  const editable = current && !stale && state === "AWAITING_REVIEW";
  const reviewable = current && !retired && (stale || state !== "APPROVED");
  const base = { ticketVersion, reviewRevision: revision };
  function submit(command: CustomerSupportReviewCommand) {
    setNotice("");
    update.mutate(command);
  }
  return (
    <section aria-label={t.title} className="grid min-w-0 gap-4 border-b pb-4">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold">{t.title}</h3>
        <span className="text-sm">{t[state]}</span>
      </div>
      {retired && <p role="status">{t.retired}</p>}
      {!retired && stale && <p role="status">{t.stale}</p>}
      <details className="grid min-w-0 gap-2 rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">{t.investigation}</summary>
        <dl className="grid gap-2 pt-2">
          <div>
            <dt className="font-semibold">{t.summary}</dt>
            <dd className="whitespace-pre-wrap break-words">{proposal.evidence.summary}</dd>
          </div>
          <div>
            <dt>{t.confidence}</dt>
            <dd>{t[proposal.evidence.confidence]}</dd>
          </div>
          {proposal.evidence.missingFacts.length > 0 && (
            <div>
              <dt>{t.missing}</dt>
              <dd>
                <ul className="list-disc ps-4">
                  {proposal.evidence.missingFacts.map((fact, index) => (
                    <li key={index} className="break-words">
                      {fact}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          <div>
            <dt>{t.agent}</dt>
            <dd className="break-all">{proposal.agentId}</dd>
          </div>
          <div>
            <dt>{t.time}</dt>
            <dd>
              <time dateTime={proposal.evidence.investigatedAt}>
                {formatInstant(proposal.evidence.investigatedAt, locale)}
              </time>
            </dd>
          </div>
          <div>
            <dt>{t.source}</dt>
            <dd className="break-all">{proposal.evidence.sourceRevision}</dd>
          </div>
        </dl>
        <ul className="pt-2">
          {proposal.evidence.sources.map(({ path, line }, index) => (
            <li className="break-all" key={index}>
              {path} · {line}
            </li>
          ))}
        </ul>
      </details>
      {proposal.reason && <p className="whitespace-pre-wrap break-words">{proposal.reason}</p>}
      {proposal.language && (
        <p className="text-sm">
          {t.language} · {proposal.language}
        </p>
      )}
      {savedBody !== null && (
        <div className="grid gap-2">
          <Label htmlFor="support-proposal-body">{t.draft}</Label>
          <Textarea
            id="support-proposal-body"
            value={body}
            readOnly={!editable || update.isPending}
            maxLength={20_000}
            onChange={(event) => {
              const body = event.currentTarget.value;
              setDraft((previous) => ({ body, revision: previous?.revision ?? revision }));
            }}
          />
          {hasNewerEdit && editable && (
            <div className="grid min-w-0 gap-2 rounded-md border p-3">
              <p role="status">{t.newerEdit}</p>
              <Label htmlFor="support-proposal-current-body">{t.latestDraft}</Label>
              <Textarea id="support-proposal-current-body" value={savedBody} readOnly />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => setDraft(undefined)}>
                  {t.loadLatest}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDraft({ body, revision })}
                >
                  {t.reapply}
                </Button>
              </div>
            </div>
          )}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!body.trim() || body === savedBody || hasNewerEdit || update.isPending}
                onClick={() => {
                  if (draft && draft.revision === revision) {
                    submit({ ...base, reviewRevision: draft.revision, action: "edit", body });
                  }
                }}
              >
                {t.save}
              </Button>
              <Button
                type="button"
                disabled={!canSend || body !== savedBody || hasNewerEdit || update.isPending}
                onClick={() => onConfirm(body, revision)}
              >
                {t.approve}
              </Button>
            </div>
          )}
        </div>
      )}
      {review.disposition && (
        <p role="status">{review.disposition === "USED" ? t.used : t.edited}</p>
      )}
      {reviewable && (
        <div className="grid gap-2">
          {review.instructions && (
            <p className="whitespace-pre-wrap break-words text-sm">{review.instructions}</p>
          )}
          <Label htmlFor="support-investigation-instructions">{t.instructions}</Label>
          <Textarea
            id="support-investigation-instructions"
            value={instructions}
            readOnly={update.isPending}
            maxLength={2000}
            onChange={(event) => setInstructions(event.currentTarget.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!instructions.trim() || update.isPending}
              onClick={() => submit({ ...base, action: "return", instructions, ccOverride })}
            >
              {t.request}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => submit({ ...base, action: "discard" })}
            >
              {t.discard}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => submit({ ...base, action: "manual" })}
            >
              {t.manual}
            </Button>
          </div>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {update.isError && <p role="alert">{t.failure}</p>}
    </section>
  );
}
