import { useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { HelpdeskClient } from "./helpdesk-client";
import {
  errorText,
  fill,
  formatInstant,
  helpdeskCopy,
  memberName,
  statusOf,
  type HelpdeskErrorKind,
  type SupportMember,
} from "./helpdesk-copy";
import { useSupportMembers, useSupportTicket, useTicketActions } from "./helpdesk-queries";
import { TicketAgentPanel } from "./ticket-agent-panel";
import { TicketAttachments } from "./ticket-attachments";
import { TicketConversation } from "./ticket-conversation";
import { TicketDraftPanel } from "./ticket-draft-panel";
import { StatusBadge } from "./ticket-list-shared";
import { TicketHistory, TicketLinks } from "./ticket-records";
import { useTicketComposer } from "./use-ticket-composer";

/**
 * One ticket for both viewers. `detail.viewer` from the API decides what is rendered: a
 * requester gets status, description, attachments and the visible conversation only; queue
 * controls, internal notes, history, links and drafting exist only for support agents.
 */
export function TicketDetail({
  client,
  scope,
  ticketId,
  locale = "en",
  basePath = "/support",
  knowledgeBasePath = "/knowledge",
  currentUserId,
  loadMembers,
}: {
  client: HelpdeskClient;
  scope: string;
  ticketId: string;
  locale?: string;
  basePath?: string;
  knowledgeBasePath?: string;
  currentUserId?: string;
  loadMembers?: () => Promise<SupportMember[]>;
}) {
  const t = helpdeskCopy(locale);
  const query = useSupportTicket(client, scope, ticketId);
  // A refused or missing ticket clears whatever was shown before.
  const blocked = query.isError && [401, 403, 404].includes(statusOf(query.error));
  const detail = blocked ? undefined : query.data;
  const agent = detail?.viewer === "SUPPORT";
  const members = useSupportMembers(scope, loadMembers, agent).data;
  const { perform, busy, stale, clearStale } = useTicketActions(client, scope, ticketId);
  const composer = useTicketComposer();
  const [reopenError, setReopenError] = useState<HelpdeskErrorKind | "">("");

  if (!detail) {
    const status = statusOf(query.error);
    return (
      <PageLayout>
        <PageHeader title={t.ticketTitle} back={{ label: t.back, to: basePath }} />
        {query.isError && !query.isFetching ? (
          <div className="space-y-3" role="alert">
            <p>
              {status === 401 || status === 403
                ? t.denied
                : status === 404
                  ? t.errors.notFound
                  : t.loadFailed}
            </p>
            {![401, 403, 404].includes(status) && (
              <Button variant="outline" onClick={() => void query.refetch()}>
                {t.retry}
              </Button>
            )}
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <LoadingSkeleton label={t.loading} variant="thread" withHeading />
            <LoadingSkeleton label={t.loading} variant="list" aria-hidden="true" />
          </div>
        )}
      </PageLayout>
    );
  }

  const { ticket } = detail;
  async function reopen() {
    setReopenError("");
    const result = await perform(() =>
      client.command(ticket.id, { action: "status", version: ticket.version, status: "REOPENED" })
    );
    if (result !== "ok" && result !== "stale") {
      setReopenError(result);
    }
  }

  return (
    <PageLayout>
      <PageHeader
        title={ticket.title}
        subtitle={`${ticket.reference} · ${t.category[ticket.category]}`}
        back={{ label: t.back, to: agent ? `${basePath}/queue` : basePath }}
        actions={
          !agent && detail.canReopen ? (
            <Button variant="outline" disabled={busy} onClick={() => void reopen()}>
              {t.reopen}
            </Button>
          ) : undefined
        }
      />
      {query.isRefetchError && !query.isFetching && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"
        >
          <span>{t.loadFailed}</span>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t.retry}
          </Button>
        </div>
      )}
      {stale && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950/30"
        >
          <span>{t.errors.stale}</span>
          <Button size="sm" variant="outline" onClick={clearStale}>
            {t.dismiss}
          </Button>
        </div>
      )}
      {reopenError && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(t, reopenError)}
        </p>
      )}
      <div
        className={
          agent ? "grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "max-w-3xl space-y-6"
        }
      >
        <div className="min-w-0 space-y-6">
          <section
            aria-labelledby="support-request"
            className="space-y-3 rounded-lg border border-border bg-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="support-request" className="text-lg font-semibold">
                {t.requestHeading}
              </h2>
              {!agent && <StatusBadge t={t} status={ticket.status} />}
            </div>
            <p className="text-sm text-muted-foreground">
              <time dateTime={ticket.createdAt}>
                {fill(t.submittedAt, { time: formatInstant(ticket.createdAt, locale) })}
              </time>
              {agent && ticket.queue?.requesterUserId && (
                <>
                  {" · "}
                  {fill(t.requestedBy, {
                    name: memberName(t, members, ticket.queue.requesterUserId, currentUserId),
                  })}
                </>
              )}
            </p>
            <p className="whitespace-pre-wrap break-words text-sm">{ticket.description}</p>
            <TicketAttachments
              t={t}
              client={client}
              detail={detail}
              onChanged={() => query.refetch()}
            />
          </section>
          <TicketConversation
            t={t}
            locale={locale}
            client={client}
            detail={detail}
            composer={composer}
            perform={perform}
            busy={busy}
            members={members}
          />
        </div>
        {agent && (
          <aside className="min-w-0 space-y-6" aria-label={t.queueControls}>
            <TicketAgentPanel
              t={t}
              locale={locale}
              client={client}
              detail={detail}
              perform={perform}
              busy={busy}
              members={members}
              currentUserId={currentUserId}
            />
            <TicketDraftPanel
              t={t}
              locale={locale}
              client={client}
              ticketId={ticket.id}
              onInsert={composer.insertDraft}
              knowledgeBasePath={knowledgeBasePath}
            />
            <TicketLinks t={t} client={client} detail={detail} perform={perform} busy={busy} />
            <TicketHistory
              t={t}
              locale={locale}
              detail={detail}
              members={members}
              currentUserId={currentUserId}
            />
          </aside>
        )}
      </div>
    </PageLayout>
  );
}
