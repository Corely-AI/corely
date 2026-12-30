import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { ExpenseClaim } from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { ClaimEditor } from "./claim-editor";
import { ClaimReimbursement } from "./claim-reimbursement";
import { ClaimDecision, ClaimOutcome } from "./claim-review";
import { PossibleDuplicates } from "./claim-suggestions";
import { formatInstant, useClaimsCopy, type ClaimsCopy } from "./claims-copy";
import {
  ClaimBadges,
  ClaimFacts,
  ClaimsLoadError,
  CommandFeedback,
  ReceiptList,
} from "./claims-shared";
import type { ClaimsClient } from "./expense-claims-api";
import { retryOutage, useClaimCommands, useClaimsScope, type ClaimCommands } from "./use-claims";

type ClaimSectionProps = {
  client: ClaimsClient;
  claim: ExpenseClaim;
  copy: ClaimsCopy;
  locale: string;
  commands: ClaimCommands;
};

/** Create, correct and read one claim. The API decides which of these the caller may do. */
export function ClaimPage() {
  const scope = useClaimsScope();
  return <ScopedClaimPage key={JSON.stringify(scope.queryKey)} scope={scope} />;
}

function ScopedClaimPage({ scope }: { scope: ReturnType<typeof useClaimsScope> }) {
  const { id } = useParams<{ id?: string }>();
  const { copy, locale } = useClaimsCopy();
  const { t } = useTranslation();
  const { client, loading, queryKey } = scope;
  const { activeWorkspace, activeWorkspaceId } = useWorkspace();
  const effective = useEffectivePermissions();
  const canBookkeep = hasPermission(effective.data?.permissions, "expenses.claims.bookkeeping");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const commands = useClaimCommands(queryKey, copy);
  const [reloads, setReloads] = useState(0);
  // A link can lead from one claim to another. What was said about the first must not follow.
  const shownId = useRef(id);
  useEffect(() => {
    if (shownId.current && shownId.current !== id) {
      commands.reset();
    }
    shownId.current = id;
  }, [id, commands]);
  const detailKey = (claimId: string | undefined) => [...queryKey, "claim", claimId];
  const record = useQuery({
    queryKey: detailKey(id),
    queryFn: ({ signal }) => {
      if (!client || !id) {
        throw new Error("No claim selected");
      }
      return client.get(id, signal);
    },
    enabled: Boolean(client && id),
    retry: retryOutage,
    meta: { persist: false },
  });
  const claim = id ? record.data : undefined;
  const from =
    location.state?.from ??
    (!claim || claim.isOwn ? "own" : claim.bookkeeping ? "bookkeeping" : "review");
  const back =
    from === "review"
      ? { label: copy.backReview, to: "/expenses/claims/review" }
      : from === "bookkeeping"
        ? { label: copy.backBookkeeping, to: "/expenses/claims/bookkeeping" }
        : { label: copy.back, to: "/expenses/claims" };

  const changed = (next: ExpenseClaim) => {
    queryClient.setQueryData(detailKey(next.id), next);
    if (!id) {
      navigate(`/expenses/claims/${next.id}`, { replace: true });
    }
  };
  const reload = async () => {
    await record.refetch();
    commands.reset();
    setReloads((count) => count + 1);
  };
  const recall = (current: ExpenseClaim, activeClient: ClaimsClient) =>
    void commands.run(async () => {
      changed(
        await commands.withKey(["recall", current.id, current.version], (key) =>
          activeClient.transition(current.id, "recall", current.version, key)
        )
      );
      return copy.recalled;
    });

  const merchant = claim?.draft?.merchant ?? claim?.submissions.at(-1)?.facts.merchant;
  const title = !id ? copy.newClaim : claim ? merchant || copy.noMerchant : copy.title;
  return (
    <PageLayout>
      <PageHeader
        title={title}
        subtitle={claim && !claim.isOwn ? claim.employeeName : undefined}
        back={back}
        actions={
          claim && (
            <>
              <ClaimBadges
                claim={{
                  status: claim.status,
                  reimbursementState: claim.bookkeeping?.reimbursementState ?? null,
                  exportState: claim.bookkeeping?.exportState ?? null,
                }}
                copy={copy}
              />
              {(claim.receipts.length > 0 ||
                claim.submissions.some(({ receipts }) => receipts.length > 0) ||
                (canBookkeep && Boolean(claim.bookkeeping?.reimbursements.length))) && (
                <Button asChild variant="outline">
                  <Link
                    to={`/finance/documents?source=claim&recordId=${encodeURIComponent(claim.id)}`}
                  >
                    {t("financeDocuments.title")}
                  </Link>
                </Button>
              )}
              {claim.actions.canRecall && client && (
                <Button
                  variant="outline"
                  disabled={commands.pending}
                  onClick={() => recall(claim, client)}
                >
                  {copy.recall}
                </Button>
              )}
            </>
          )
        }
      />
      {!client ? (
        loading ? (
          <LoadingSkeleton variant="form" label={copy.loading} />
        ) : (
          <p role="alert">{copy.denied}</p>
        )
      ) : id && record.isError && !claim ? (
        <ClaimsLoadError error={record.error} copy={copy} onRetry={() => void record.refetch()} />
      ) : id && !claim ? (
        <LoadingSkeleton variant="form" label={copy.loading} />
      ) : (
        <>
          <CommandFeedback commands={commands} copy={copy} onReload={() => void reload()} />
          {claim && <ClaimOutcome claim={claim} copy={copy} />}
          {claim && (
            <PossibleDuplicates {...{ client, claim, from, copy, locale }} scopeKey={queryKey} />
          )}
          {!claim || claim.actions.canEdit ? (
            <ClaimEditor
              key={`${claim?.id ?? "new"}:${reloads}`}
              client={client}
              scopeKey={queryKey}
              claim={claim}
              defaultCurrency={activeWorkspace?.currency}
              copy={copy}
              locale={locale}
              commands={commands}
              onChanged={changed}
            />
          ) : (
            <CurrentClaim {...{ client, claim, copy, locale, commands }} />
          )}
          {claim?.actions.canDecide && (
            <ClaimDecision
              key={`${claim.id}:${claim.version}`}
              {...{ client, claim, copy, locale, commands }}
              onChanged={changed}
              workspaceId={activeWorkspaceId ?? ""}
            />
          )}
          {claim?.bookkeeping && (
            <ClaimReimbursement
              key={`payments:${claim.version}`}
              {...{ client, claim, copy, locale, commands }}
              bookkeeping={claim.bookkeeping}
              onChanged={changed}
            />
          )}
          {claim && <ClaimHistory {...{ client, claim, copy, locale, commands }} />}
        </>
      )}
    </PageLayout>
  );
}

/** Read-only view: the latest submission, or the withdrawn draft if nothing was submitted. */
function CurrentClaim({ client, claim, copy, locale, commands }: ClaimSectionProps) {
  const submission = claim.submissions.at(-1);
  const facts = submission?.facts ?? claim.draft;
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>{copy.details}</CardTitle>
          {submission && (
            <p className="text-sm text-muted-foreground">
              {copy.submission} {submission.number} ·{" "}
              {formatInstant(submission.submittedAt, locale)}
            </p>
          )}
        </CardHeader>
        <CardContent>
          {facts && (
            <ClaimFacts
              facts={facts}
              allocationLabels={submission?.allocationLabels}
              exceptions={submission?.exceptions}
              copy={copy}
              locale={locale}
            />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{copy.receipts}</CardTitle>
        </CardHeader>
        <CardContent>
          <ReceiptList
            client={client}
            claimId={claim.id}
            receipts={submission?.receipts ?? claim.receipts}
            copy={copy}
            locale={locale}
            commands={commands}
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** What happened when, followed by earlier submissions exactly as they were sent. */
function ClaimHistory({ client, claim, copy, locale, commands }: ClaimSectionProps) {
  const earlier = claim.actions.canEdit ? claim.submissions : claim.submissions.slice(0, -1);
  if (!claim.history.length) {
    return null;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy.history}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <ol className="space-y-3">
          {claim.history.map((event) => (
            <li key={event.version} className="text-sm">
              <span className="font-medium">{copy.events[event.action]}</span>{" "}
              <time className="text-muted-foreground" dateTime={event.at}>
                {formatInstant(event.at, locale)}
                {event.actorName && ` · ${event.actorName}`}
              </time>
              {event.acceptedExceptions.length > 0 && (
                <p className="text-muted-foreground">
                  {copy.accepted}:{" "}
                  {event.acceptedExceptions.map((code) => copy.exceptionCodes[code]).join(", ")}
                </p>
              )}
              {event.note && <p className="whitespace-pre-wrap break-words">{event.note}</p>}
            </li>
          ))}
        </ol>
        {earlier.length > 0 && (
          <section className="space-y-2" aria-labelledby="claim-earlier">
            <h4 id="claim-earlier" className="text-sm font-medium">
              {copy.earlier}
            </h4>
            {[...earlier].reverse().map((submission) => (
              <details key={submission.number} className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm">
                  {copy.submission} {submission.number} ·{" "}
                  {formatInstant(submission.submittedAt, locale)}
                </summary>
                <div className="space-y-4 pt-4">
                  <ClaimFacts
                    facts={submission.facts}
                    allocationLabels={submission.allocationLabels}
                    exceptions={submission.exceptions}
                    copy={copy}
                    locale={locale}
                  />
                  <ReceiptList
                    client={client}
                    claimId={claim.id}
                    receipts={submission.receipts}
                    copy={copy}
                    locale={locale}
                    commands={commands}
                  />
                </div>
              </details>
            ))}
          </section>
        )}
      </CardContent>
    </Card>
  );
}
