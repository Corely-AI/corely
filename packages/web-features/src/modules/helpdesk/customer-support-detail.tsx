import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IssuePrioritySchema,
  SupportTicketStatusSchema,
  type CustomerSupportDetail,
  type SupportTicketCommand,
} from "@corely/contracts";
import { Button, Label, LoadingSkeleton, Textarea } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  customerSupportKeys,
  customerSupportPath,
  privateCustomerQuery,
} from "./customer-support-client";
import {
  customerSupportCopy,
  customerSupportChannelLabel,
  customerSupportStatusCopy,
  formatCustomerAge,
  nextCustomerAction,
} from "./customer-support-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { customerEmailCopy } from "./customer-support-email-copy";
import { CustomerSupportEmailReplies } from "./customer-support-email-replies";
import { CustomerSupportChannelReplies } from "./customer-support-channel-replies";
import {
  fill,
  formatInstant,
  helpdeskErrorKind,
  memberName,
  supportStatusTransitions,
} from "./helpdesk-copy";
import { useSupportMembers } from "./helpdesk-queries";
import { ResponseTargetBadge } from "./response-target-badge";
import { TicketHistory } from "./ticket-records";
import { StatusBadge, isDenied, selectClass } from "./ticket-list-shared";

export function CustomerSupportDetailView({
  client,
  scope,
  locale,
  loadMembers,
  id,
}: CustomerSupportViewProps & { id: string }) {
  const c = customerSupportCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const emailCopy = customerEmailCopy(locale);
  const queryClient = useQueryClient();
  const key = customerSupportKeys.detail(scope, id);
  const query = useQuery({
    ...privateCustomerQuery,
    queryKey: key,
    queryFn: ({ signal }) => client.detail(id, signal),
  });
  const members = useSupportMembers(scope, loadMembers, query.isSuccess);
  const email = useQuery({
    ...privateCustomerQuery,
    queryKey: [...customerSupportKeys.emailConversation(scope, id), query.data?.ticket.version],
    queryFn: ({ signal }) => client.emailConversation(id, signal),
    enabled: query.isSuccess && query.data.ticket.channel === "EMAIL",
  });
  const mutating = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [note, setNote] = useState("");
  const noteKeys = useRef(new Map<string, string>());
  const back = { label: c.queue, to: customerSupportPath };

  async function change(run: () => Promise<CustomerSupportDetail>) {
    if (mutating.current) {
      return false;
    }
    mutating.current = true;
    setBusy(true);
    setNotice("");
    try {
      queryClient.setQueryData(key, await run());
      void queryClient.invalidateQueries({ queryKey: customerSupportKeys.lists(scope) });
      return true;
    } catch (error) {
      const kind = helpdeskErrorKind(error);
      setNotice(t.errors[kind]);
      if (kind === "stale" || kind === "denied" || kind === "notFound") {
        await query.refetch();
      }
      return false;
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  if (query.isPending || query.isError) {
    return (
      <PageLayout>
        <PageHeader title={c.conversation} back={back} />
        {query.isPending ? (
          <LoadingSkeleton variant="form" label={t.loading} />
        ) : (
          <div className="space-y-3" role="alert">
            <p>{t.errors[helpdeskErrorKind(query.error)]}</p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t.retry}
            </Button>
          </div>
        )}
      </PageLayout>
    );
  }

  const { ticket, messages, attachments } = query.data;
  const originalEmail = email.data?.messages.find((message) => message.original);
  const command = (input: SupportTicketCommand) => change(() => client.command(id, input));

  async function addNote(event: FormEvent) {
    event.preventDefault();
    const body = note.trim();
    if (!body) {
      return;
    }
    const key = noteKeys.current.get(body) ?? crypto.randomUUID();
    noteKeys.current.set(body, key);
    if (
      await change(() => client.addNote(id, { body, version: ticket.version, idempotencyKey: key }))
    ) {
      noteKeys.current.delete(body);
      setNote("");
    }
  }

  async function openAttachment(attachmentId: string) {
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setNotice(t.imageOpenFailed);
      return;
    }
    popup.opener = null;
    try {
      popup.location.replace(await client.attachmentUrl(id, attachmentId));
    } catch (error) {
      popup.close();
      setNotice(isDenied(error) ? t.denied : t.imageOpenFailed);
      if (isDenied(error)) {
        await query.refetch();
      }
    }
  }

  return (
    <PageLayout>
      <PageHeader
        title={ticket.title}
        subtitle={ticket.reference}
        back={back}
        actions={<StatusBadge status={ticket.status} t={t} />}
      />
      {notice && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
          role="alert"
        >
          <span>{notice}</span>
          <Button size="sm" variant="outline" onClick={() => setNotice("")}>
            {t.dismiss}
          </Button>
        </div>
      )}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <section
            aria-labelledby="customer-conversation-heading"
            className="grid min-w-0 gap-4 rounded-lg border bg-card p-4 sm:p-6"
          >
            <h2 className="text-lg font-semibold" id="customer-conversation-heading">
              {c.conversation}
            </h2>
            <div className="grid gap-1">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
                <p className="break-all font-medium">
                  {ticket.contact.name || ticket.contact.email}
                </p>
                <time dateTime={ticket.createdAt} className="text-muted-foreground">
                  {formatInstant(ticket.createdAt, locale)}
                </time>
              </div>
              {ticket.contact.name && ticket.contact.email && (
                <p className="break-all text-sm text-muted-foreground">{ticket.contact.email}</p>
              )}
            </div>
            {(ticket.channel === "EMAIL" || ticket.channel === "MANUAL") && (
              <p className="whitespace-pre-wrap break-words text-sm">
                {originalEmail?.body || ticket.description}
              </p>
            )}
            {ticket.channel === "EMAIL" && email.isPending && (
              <LoadingSkeleton variant="list" label={t.loading} />
            )}
            {ticket.channel === "EMAIL" && email.isError && (
              <div role="alert" className="space-y-2">
                <p>{t.errors[helpdeskErrorKind(email.error)]}</p>
                <Button variant="outline" onClick={() => void email.refetch()}>
                  {t.retry}
                </Button>
              </div>
            )}
            {originalEmail && (
              <p className="text-sm text-muted-foreground">
                {originalEmail.senderVerified ? emailCopy.verified : emailCopy.unverified}
              </p>
            )}
            {originalEmail?.attachmentWarning && (
              <p className="text-sm">{emailCopy.attachmentWarning}</p>
            )}
            {email.data?.messages
              .filter((message) => !message.original)
              .map((message) => (
                <article className="grid min-w-0 gap-2 border-t pt-4 text-sm" key={message.id}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-semibold">{emailCopy.customerFollowUp}</h3>
                    <time dateTime={message.sentAt}>{formatInstant(message.sentAt, locale)}</time>
                  </div>
                  <p className="whitespace-pre-wrap break-words">{message.body}</p>
                  {message.attachmentWarning && <p>{emailCopy.attachmentWarning}</p>}
                </article>
              ))}
            {attachments.length > 0 && (
              <ul aria-label={t.attachments} className="flex flex-wrap gap-2">
                {attachments.map((attachment, index) => (
                  <li key={attachment.id}>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void openAttachment(attachment.id)}
                    >
                      {fill(c.attachment, { number: index + 1 })}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {ticket.channel === "EMAIL" && (
              <CustomerSupportEmailReplies
                key={`${scope}:${id}`}
                client={client}
                scope={scope}
                id={id}
                locale={locale}
                version={ticket.version}
                conversationReady={email.isSuccess}
              />
            )}
            {(ticket.channel === "WEB_CHAT" || ticket.channel === "MOBILE") && (
              <CustomerSupportChannelReplies
                locale={locale}
                client={client}
                scope={scope}
                id={id}
                version={ticket.version}
              />
            )}
          </section>
          <section
            aria-labelledby="customer-notes-heading"
            className="grid min-w-0 gap-4 rounded-lg border bg-card p-4 sm:p-6"
          >
            <h2 className="text-lg font-semibold" id="customer-notes-heading">
              {c.notes}
            </h2>
            {messages.length > 0 && (
              <ul className="space-y-3">
                {messages.map((message) => (
                  <li key={message.id} className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
                    <div className="flex flex-wrap justify-between gap-2 text-muted-foreground">
                      <span>
                        {message.mine ? t.you : memberName(t, members.data, message.authorUserId)}
                      </span>
                      <time dateTime={message.createdAt}>
                        {formatInstant(message.createdAt, locale)}
                      </time>
                    </div>
                    <p className="whitespace-pre-wrap break-words">{message.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <form className="grid gap-2" onSubmit={(event) => void addNote(event)}>
              <Label htmlFor="customer-private-note">{c.note}</Label>
              <Textarea
                id="customer-private-note"
                value={note}
                rows={4}
                maxLength={4000}
                disabled={busy}
                onChange={(event) => setNote(event.target.value)}
                placeholder={c.notePlaceholder}
              />
              <div>
                <Button type="submit" disabled={busy || !note.trim()}>
                  {c.addNote}
                </Button>
              </div>
            </form>
          </section>
        </div>
        <aside className="grid min-w-0 content-start gap-4">
          <section
            aria-labelledby="customer-details-heading"
            className="grid min-w-0 content-start gap-4 self-start rounded-lg border bg-card p-4 sm:p-6"
          >
            <h2 className="text-lg font-semibold" id="customer-details-heading">
              {c.details}
            </h2>
            <dl className="grid gap-2 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt>{c.channel}</dt>
                <dd>{customerSupportChannelLabel(ticket.channel, c)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt>{c.age}</dt>
                <dd>{formatCustomerAge(ticket.createdAt, locale)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt>{c.nextAction}</dt>
                <dd>{nextCustomerAction(ticket, locale)}</dd>
              </div>
              <div className="grid gap-1">
                <dt>{t.colTarget}</dt>
                <dd>
                  <ResponseTargetBadge t={t} locale={locale} target={ticket.queue.responseTarget} />
                </dd>
              </div>
            </dl>
            <div className="grid gap-1">
              <Label htmlFor="customer-assignee">{c.selectAssignee}</Label>
              <select
                id="customer-assignee"
                className={selectClass}
                value={ticket.queue.assigneeUserId ?? ""}
                disabled={busy || !members.isSuccess}
                onChange={(event) =>
                  void command({
                    action: "assign",
                    version: ticket.version,
                    assigneeUserId: event.target.value || null,
                  })
                }
              >
                <option value="">{t.unassigned}</option>
                {ticket.queue.assigneeUserId &&
                  !members.data?.some(({ userId }) => userId === ticket.queue.assigneeUserId) && (
                    <option value={ticket.queue.assigneeUserId}>{t.unknownMember}</option>
                  )}
                {members.data?.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </select>
              {members.isError && (
                <p role="status" className="text-sm">
                  {t.loadFailed}
                </p>
              )}
            </div>
            <div className="grid gap-1">
              <Label htmlFor="customer-priority">{t.colPriority}</Label>
              <select
                id="customer-priority"
                className={selectClass}
                value={ticket.queue.priority}
                disabled={busy}
                onChange={(event) => {
                  const priority = IssuePrioritySchema.parse(event.target.value);
                  void command({ action: "priority", version: ticket.version, priority });
                }}
              >
                {IssuePrioritySchema.options.map((priority) => (
                  <option key={priority} value={priority}>
                    {t.priority[priority]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="customer-status">{c.selectStatus}</Label>
              <select
                id="customer-status"
                className={selectClass}
                value={ticket.status}
                disabled={busy}
                onChange={(event) => {
                  const status = SupportTicketStatusSchema.parse(event.target.value);
                  void command({ action: "status", version: ticket.version, status });
                }}
              >
                {[
                  ticket.status,
                  ...supportStatusTransitions[ticket.status].filter(
                    (status) => status !== "CLOSED"
                  ),
                ].map((status) => (
                  <option key={status} value={status}>
                    {t.status[status]}
                  </option>
                ))}
              </select>
            </div>
          </section>
          <TicketHistory t={t} locale={locale} detail={query.data} members={members.data} />
        </aside>
      </div>
    </PageLayout>
  );
}
