import { useState, type FormEvent } from "react";
import { Badge, Button, Input, Label } from "@corely/ui";
import {
  SUPPORT_TICKET_MAX_LINKS,
  SupportTicketLinkInputSchema,
  SupportTicketLinkKindSchema,
  type SupportTicketDetail,
  type SupportTicketLinkInput,
} from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import {
  errorText,
  fill,
  formatInstant,
  memberName,
  type HelpdeskCopy,
  type HelpdeskErrorKind,
  type SupportMember,
} from "./helpdesk-copy";
import type { PerformTicketAction } from "./helpdesk-queries";
import { selectClass } from "./ticket-list-shared";

type Kind = SupportTicketLinkInput["kind"];

/** Agent-only references to Tasks and Requests. Only ids are linked; nothing is copied. */
export function TicketLinks({
  t,
  client,
  detail,
  perform,
  busy,
}: {
  t: HelpdeskCopy;
  client: HelpdeskClient;
  detail: SupportTicketDetail;
  perform: PerformTicketAction;
  busy: boolean;
}) {
  const [kind, setKind] = useState<Kind>("task");
  const [id, setId] = useState("");
  const [error, setError] = useState<HelpdeskErrorKind | "invalidId" | "">("");
  const full = detail.links.length >= SUPPORT_TICKET_MAX_LINKS;

  async function run(action: () => ReturnType<HelpdeskClient["addLink"]>) {
    setError("");
    const result = await perform(action);
    if (result !== "ok" && result !== "stale") {
      setError(result);
    }
    return result;
  }
  async function add(event: FormEvent) {
    event.preventDefault();
    const link = SupportTicketLinkInputSchema.safeParse({ kind, id: id.trim() });
    if (!link.success) {
      setError("invalidId");
      return;
    }
    if ((await run(() => client.addLink(detail.ticket.id, link.data))) === "ok") {
      setId("");
    }
  }

  return (
    <section
      aria-labelledby="support-links"
      className="space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="support-links" className="text-lg font-semibold">
        {t.linksTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{t.linksIntro}</p>
      {detail.links.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noLinks}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border text-sm">
          {detail.links.map((link, index) => (
            <li
              key={
                link.linkId ??
                (link.status === "available" ? `${link.kind}:${link.id}` : `unavailable:${index}`)
              }
              className="flex flex-wrap items-center justify-between gap-2 p-2"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge variant="outline">{t.linkKind[link.kind]}</Badge>
                {link.status === "available" ? (
                  <span className="break-all font-mono text-xs">{link.id}</span>
                ) : (
                  <span className="text-muted-foreground">{t.linkUnavailable}</span>
                )}
              </span>
              {(link.linkId || link.status === "available") && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={
                    link.status === "available"
                      ? fill(t.removeLink, { kind: t.linkKind[link.kind], id: link.id })
                      : `${t.remove} ${t.linkKind[link.kind]} – ${t.linkUnavailable}`
                  }
                  onClick={() => {
                    if (link.linkId) {
                      const linkId = link.linkId;
                      void run(() => client.removeLinkReference(detail.ticket.id, linkId));
                    } else if (link.status === "available") {
                      void run(() =>
                        client.removeLink(detail.ticket.id, { kind: link.kind, id: link.id })
                      );
                    }
                  }}
                >
                  {t.remove}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        aria-label={t.addLink}
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => void add(event)}
        noValidate
      >
        <div className="grid gap-1">
          <Label htmlFor="support-link-kind">{t.linkKindLabel}</Label>
          <select
            id="support-link-kind"
            className={selectClass}
            value={kind}
            onChange={(event) => setKind(event.target.value as Kind)}
          >
            {SupportTicketLinkKindSchema.options.map((value) => (
              <option key={value} value={value}>
                {t.linkKind[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid min-w-40 flex-1 gap-1">
          <Label htmlFor="support-link-id">{t.linkIdLabel}</Label>
          <Input
            id="support-link-id"
            maxLength={160}
            value={id}
            onChange={(event) => setId(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" disabled={busy || full || !id.trim()}>
          {t.addLink}
        </Button>
      </form>
      {full && <p className="text-sm text-muted-foreground">{t.linksFull}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error === "invalidId"
            ? t.linkIdInvalid
            : error === "invalid" || error === "notFound"
              ? t.linkRejected
              : errorText(t, error)}
        </p>
      )}
    </section>
  );
}

/** Agent-only history of what happened to the ticket, oldest first as the API returns it. */
export function TicketHistory({
  t,
  locale,
  detail,
  members,
  currentUserId,
}: {
  t: HelpdeskCopy;
  locale: string;
  detail: Pick<SupportTicketDetail, "history">;
  members?: SupportMember[];
  currentUserId?: string;
}) {
  const statuses: Record<string, string> = t.status;
  const priorities: Record<string, string> = t.priority;
  const kinds: Record<string, string> = t.linkKind;
  return (
    <section
      aria-labelledby="support-history"
      className="space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="support-history" className="text-lg font-semibold">
        {t.historyTitle}
      </h2>
      {detail.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noHistory}</p>
      ) : (
        <ol className="space-y-2 text-sm">
          {detail.history.map((entry) => {
            const to = entry.detail?.to;
            const extra =
              entry.type === "STATUS_CHANGED" && to
                ? statuses[to]
                : entry.type === "PRIORITY_CHANGED" && to
                  ? priorities[to]
                  : entry.type === "ASSIGNED"
                    ? memberName(t, members, entry.detail?.assigneeUserId || null, currentUserId)
                    : entry.detail?.kind
                      ? kinds[entry.detail.kind]
                      : undefined;
            return (
              <li key={entry.id} className="border-l-2 border-border pl-3">
                <span className="font-medium">{t.history[entry.type]}</span>
                {extra && <span>: {extra}</span>}
                <span className="block text-xs text-muted-foreground">
                  {entry.actorUserId
                    ? memberName(t, members, entry.actorUserId, currentUserId)
                    : t.system}
                  {" · "}
                  <time dateTime={entry.createdAt}>{formatInstant(entry.createdAt, locale)}</time>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
