import {
  FinanceMcpApprovalIdSchema,
  type FinanceMcpApproval,
  resolveCorelyLocale,
} from "@corely/contracts";
import { Button, Card, CardContent, LoadingSkeleton, Skeleton } from "@corely/ui";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { subscribeWorkspace } from "@corely/web-shared/shared/workspaces/workspace-store";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import {
  createFinanceMcpClient,
  isFinanceMcpConflict,
  isFinanceMcpScopeError,
} from "./finance-mcp-client";
import { financeMcpCopy, type FinanceMcpCopy } from "./finance-mcp-copy";
import { FinanceMcpReviewPreview } from "./finance-mcp-review-preview";

type ViewState =
  | { kind: "loading" | "denied" | "failed" }
  | { kind: "approval"; approval: FinanceMcpApproval };

export function FinanceMcpReviewPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { i18n } = useTranslation();
  const locale = resolveCorelyLocale(i18n.language);
  const copy = financeMcpCopy[locale];

  if (
    !user?.activeTenantId ||
    !activeWorkspace ||
    !id ||
    !FinanceMcpApprovalIdSchema.safeParse(id).success
  ) {
    return (
      <ReviewLayout title={copy.review}>
        <p role="alert">{copy.denied}</p>
        <BackLink copy={copy} />
      </ReviewLayout>
    );
  }
  return (
    <ScopedFinanceMcpReview
      key={JSON.stringify([user.userId, user.activeTenantId, activeWorkspace.id, id])}
      id={id}
      workspaceId={activeWorkspace.id}
      copy={copy}
      locale={locale}
    />
  );
}

function ScopedFinanceMcpReview({
  id,
  workspaceId,
  locale,
  copy,
}: {
  id: string;
  workspaceId: string;
  locale: string;
  copy: FinanceMcpCopy;
}) {
  const client = useMemo(() => createFinanceMcpClient(workspaceId), [workspaceId]);
  const lifetime = useRef<AbortController>();
  const busy = useRef(false);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [submitting, setSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState<"stale" | "decisionFailed">();

  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    lifetime.current = controller;
    const unsubscribe = subscribeWorkspace((next) => {
      if (next !== workspaceId) {
        controller.abort();
      }
    });
    setView({ kind: "loading" });
    void client.approval(id, signal).then(
      (approval) => {
        if (!signal.aborted) {
          setView({ kind: "approval", approval });
        }
      },
      (error: unknown) => {
        if (!signal.aborted) {
          setView({ kind: isFinanceMcpScopeError(error) ? "denied" : "failed" });
        }
      }
    );
    return () => {
      controller.abort();
      unsubscribe();
      lifetime.current = undefined;
    };
  }, [client, id, loadAttempt, workspaceId]);

  const currentState = view.kind === "approval" ? view.approval.state : view.kind;
  useEffect(() => {
    if (
      currentState === "confirmed" ||
      currentState === "cancelled" ||
      currentState === "expired" ||
      currentState === "denied"
    ) {
      outcomeRef.current?.focus();
    }
  }, [currentState]);

  async function decide(decision: "confirm" | "cancel") {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || busy.current) {
      return;
    }
    busy.current = true;
    setSubmitting(true);
    setDecisionError(undefined);

    try {
      const approval = await client.decide(id, decision, signal);
      if (!signal.aborted) {
        setView({ kind: "approval", approval });
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      if (isFinanceMcpScopeError(error)) {
        setView({ kind: "denied" });
        return;
      }
      // The server may already have saved this draft if the response was lost.
      try {
        const approval = await client.approval(id, signal);
        if (!signal.aborted) {
          setView({ kind: "approval", approval });
          if (approval.state === "pending") {
            setDecisionError(isFinanceMcpConflict(error) ? "stale" : "decisionFailed");
          }
        }
      } catch (statusError) {
        if (!signal.aborted) {
          if (isFinanceMcpScopeError(statusError)) {
            setView({ kind: "denied" });
          } else {
            setDecisionError(isFinanceMcpConflict(error) ? "stale" : "decisionFailed");
          }
        }
      }
    } finally {
      busy.current = false;
      if (!signal.aborted) {
        setSubmitting(false);
      }
    }
  }

  if (view.kind === "loading") {
    return (
      <ReviewLayout title={copy.review}>
        <LoadingSkeleton label={copy.loading}>
          <Card>
            <CardContent className="space-y-3 p-5">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </CardContent>
          </Card>
        </LoadingSkeleton>
      </ReviewLayout>
    );
  }
  if (view.kind !== "approval") {
    const denied = view.kind === "denied";
    return (
      <ReviewLayout title={copy.review}>
        <div ref={outcomeRef} tabIndex={-1} role="alert">
          {denied ? copy.denied : copy.failed}
        </div>
        {denied ? (
          <BackLink copy={copy} />
        ) : (
          <Button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{copy.retry}</Button>
        )}
      </ReviewLayout>
    );
  }

  const { approval } = view;
  const title = copy.actions[approval.operation];
  if (approval.state !== "pending") {
    const result = approval.state === "confirmed" ? approval.result : undefined;
    const href = result ? draftDestination(approval.operation, result.sourceUrl) : undefined;
    const outcome = approval.state === "confirmed" ? "saved" : approval.state;
    return (
      <ReviewLayout title={title}>
        <Card>
          <CardContent className="space-y-3 p-5" ref={outcomeRef} tabIndex={-1} role="status">
            <h2 className="text-lg font-semibold">{copy[outcome]}</h2>
            <p className="text-sm text-muted-foreground">{copy[`${outcome}Body`]}</p>
          </CardContent>
        </Card>
        {href ? (
          <Button asChild>
            <Link to={href}>{copy.openDraft}</Link>
          </Button>
        ) : (
          <BackLink copy={copy} />
        )}
      </ReviewLayout>
    );
  }

  return (
    <ReviewLayout title={title}>
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>{copy.reviewIntro}</p>
        <p>
          {copy.expires}{" "}
          <time dateTime={approval.expiresAt}>
            {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
              new Date(approval.expiresAt)
            )}
          </time>
        </p>
      </div>
      <FinanceMcpReviewPreview preview={approval.preview} copy={copy} locale={locale} />
      {decisionError && (
        <p role="alert" className="text-sm text-destructive">
          {copy[decisionError]}
        </p>
      )}
      {submitting && (
        <p role="status" className="text-sm">
          {copy.deciding}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={submitting || decisionError === "stale"}
          onClick={() => void decide("confirm")}
        >
          {copy.approve}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={submitting}
          onClick={() => void decide("cancel")}
        >
          {copy.reject}
        </Button>
      </div>
    </ReviewLayout>
  );
}

function ReviewLayout({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      <h1 className="text-h1 text-foreground">{title}</h1>
      {children}
    </section>
  );
}

function BackLink({ copy }: { copy: FinanceMcpCopy }) {
  return (
    <Button variant="outline" asChild>
      <Link to="/apps">{copy.back}</Link>
    </Button>
  );
}

function draftDestination(operation: FinanceMcpApproval["operation"], sourceUrl: string) {
  const url = new URL(sourceUrl, window.location.origin);
  const prefix = operation.startsWith("invoice.") ? "/invoices/" : "/expenses/";
  if (!url.pathname.startsWith(prefix)) {
    return undefined;
  }
  return url.pathname + url.search;
}
