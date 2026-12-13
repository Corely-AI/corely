import { useState, type FormEvent } from "react";
import { Badge, Button, Label, Textarea } from "@corely/ui";
import type { SupportTicketDetail, SupportTicketMessage } from "@corely/contracts";
import { SUPPORT_MESSAGE_MAX_LENGTH } from "@corely/contracts";
import {
  errorText,
  formatInstant,
  type HelpdeskCopy,
  type HelpdeskErrorKind,
  type SupportMember,
} from "./helpdesk-copy";
import type { PerformTicketAction } from "./helpdesk-queries";
import type { HelpdeskClient } from "./helpdesk-client";
import type { TicketComposer } from "./use-ticket-composer";

function authorLabel(
  t: HelpdeskCopy,
  message: SupportTicketMessage,
  members: SupportMember[] | undefined
) {
  if (message.mine) {
    return t.you;
  }
  if (message.author === "REQUESTER") {
    return t.requester;
  }
  const name = members?.find((member) => member.userId === message.authorUserId)?.name;
  return name ? `${name} · ${t.supportTeam}` : t.supportTeam;
}

/**
 * Conversation and composer for both viewers. Requesters only ever see requester-visible
 * replies and a plain reply box; internal notes and the visibility choice are agent-only.
 */
export function TicketConversation({
  t,
  locale,
  client,
  detail,
  composer,
  perform,
  busy,
  members,
}: {
  t: HelpdeskCopy;
  locale: string;
  client: HelpdeskClient;
  detail: SupportTicketDetail;
  composer: TicketComposer;
  perform: PerformTicketAction;
  busy: boolean;
  members?: SupportMember[];
}) {
  const agent = detail.viewer === "SUPPORT";
  const [error, setError] = useState<HelpdeskErrorKind | "">("");
  const [sent, setSent] = useState("");
  // Defense in depth: even if a note reached a requester's browser it is not rendered.
  const messages = detail.messages.filter((message) => agent || message.visibility === "REPLY");
  const internal = agent && composer.visibility === "INTERNAL";
  const canWrite = agent || detail.canReply;

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!composer.body.trim() || busy) {
      return;
    }
    setError("");
    setSent("");
    const message = composer.message();
    const result = await perform(() => client.postMessage(detail.ticket.id, message));
    if (result === "ok") {
      setSent(message.visibility === "INTERNAL" ? t.noteSaved : t.replySent);
      composer.sent(message);
    } else if (result !== "stale") {
      setError(result);
    }
  }

  return (
    <section aria-labelledby="support-conversation" className="space-y-4">
      <h2 id="support-conversation" className="text-lg font-semibold">
        {t.conversation}
      </h2>
      {messages.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noMessages}</p>
      ) : (
        <ol className="space-y-3">
          {messages.map((message) => {
            const note = message.visibility === "INTERNAL";
            return (
              <li
                key={message.id}
                data-visibility={message.visibility}
                className={
                  note
                    ? "rounded-lg border-2 border-dashed border-amber-500 bg-amber-50 p-3 dark:bg-amber-950/30"
                    : "rounded-lg border border-border bg-card p-3"
                }
              >
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{authorLabel(t, message, members)}</span>
                  <time className="text-muted-foreground" dateTime={message.createdAt}>
                    {formatInstant(message.createdAt, locale)}
                  </time>
                  {agent && (
                    <Badge variant={note ? "outline" : "secondary"}>
                      {note ? t.internalBadge : t.replyBadge}
                    </Badge>
                  )}
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{message.body}</p>
              </li>
            );
          })}
        </ol>
      )}
      {canWrite ? (
        <form
          aria-label={agent ? t.composerLabel : t.replyLabel}
          className={
            internal
              ? "space-y-3 rounded-lg border-2 border-dashed border-amber-500 bg-amber-50 p-4 dark:bg-amber-950/30"
              : "space-y-3 rounded-lg border border-border bg-card p-4"
          }
          onSubmit={(event) => void send(event)}
        >
          {agent && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t.visibilityLegend}</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="support-visibility"
                    checked={composer.visibility === "REPLY"}
                    onChange={() => composer.setVisibility("REPLY")}
                  />
                  {t.visibilityReply}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="support-visibility"
                    checked={composer.visibility === "INTERNAL"}
                    onChange={() => composer.setVisibility("INTERNAL")}
                  />
                  {t.visibilityInternal}
                </label>
              </div>
            </fieldset>
          )}
          <div className="grid gap-1">
            <Label htmlFor="support-message">
              {internal ? t.internalLabel : agent ? t.visibilityReply : t.replyLabel}
            </Label>
            <Textarea
              id="support-message"
              rows={5}
              maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
              value={composer.body}
              aria-describedby="support-message-hint"
              onChange={(event) => composer.setBody(event.target.value)}
            />
            <p id="support-message-hint" className="text-sm text-muted-foreground">
              {internal
                ? t.internalHint
                : agent
                  ? composer.fromDraft
                    ? t.draftReviewHint
                    : t.replyHintAgent
                  : t.replyHintRequester}
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {errorText(t, error)}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !composer.body.trim()}>
              {internal ? t.saveNote : t.sendReply}
            </Button>
            <span role="status" className="text-sm text-muted-foreground">
              {sent}
            </span>
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{t.replyClosed}</p>
      )}
    </section>
  );
}
