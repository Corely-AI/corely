import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Label,
  Textarea,
} from "@corely/ui";
import { resolveCorelyLocale, type ConfirmSupportEmailReply } from "@corely/contracts";
import {
  customerSupportKeys,
  privateCustomerQuery,
  type CustomerSupportClient,
} from "./customer-support-client";
import { formatInstant, helpdeskErrorKind } from "./helpdesk-copy";
import copy from "./locales/customer-support-email-reply-copy.json";

const catalogs: Partial<Record<string, typeof copy.en>> = copy;

export function CustomerSupportEmailReplies({
  client,
  scope,
  id,
  locale,
  version,
}: {
  client: CustomerSupportClient;
  scope: string;
  id: string;
  locale: string;
  version: number;
}) {
  const t = catalogs[resolveCorelyLocale(locale)] ?? copy.en;
  const cache = useQueryClient();
  const queryKey = customerSupportKeys.emailReplies(scope, id);
  const query = useQuery({
    ...privateCustomerQuery,
    queryKey,
    queryFn: ({ signal }) => client.emailReplies(id, signal),
    refetchInterval: (query) =>
      query.state.data?.replies.some(({ status }) => status === "PENDING" || status === "ACCEPTED")
        ? 5_000
        : false,
  });
  const [body, setBody] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmSupportEmailReply>();
  const [review, setReview] = useState(false);
  const [notice, setNotice] = useState("");

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey }),
      cache.invalidateQueries({ queryKey: customerSupportKeys.detail(scope, id) }),
      cache.invalidateQueries({ queryKey: customerSupportKeys.lists(scope) }),
    ]);
  }

  const update = useMutation({
    mutationFn: (command: ConfirmSupportEmailReply | string) =>
      typeof command === "string"
        ? client.recoverEmailReply(id, command)
        : client.approveEmailReply(id, command),
    onSuccess: async (_result, command) => {
      if (typeof command !== "string") {
        setReview(false);
        setConfirmation(undefined);
        setBody("");
      }
      setNotice("");
      await refresh();
    },
    onError: (error) => {
      setNotice(helpdeskErrorKind(error) === "stale" ? t.stale : t.failedAction);
      void refresh();
    },
  });

  if (query.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t.loading}
      </p>
    );
  }
  if (query.isError) {
    return (
      <div className="space-y-2">
        <p role="alert">{t.loadFailed}</p>
        <Button variant="outline" onClick={() => void refresh()}>
          {t.refresh}
        </Button>
      </div>
    );
  }

  const { addressing, paused, replies, version: actualVersion } = query.data;
  const blocked = replies.some(
    ({ status, reason, to }) =>
      status === "PENDING" ||
      status === "ACCEPTED" ||
      status === "UNCERTAIN" ||
      (to === addressing?.to && (reason === "BOUNCED" || reason === "COMPLAINED"))
  );
  const fresh = version === actualVersion;
  const canSend = fresh && addressing && !paused && !blocked;
  const displayedStatus = replies.some((reply) => reply.status === "SENT") ? t.nextAction : null;

  return (
    <section aria-label={t.title} className="grid min-w-0 gap-4 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t.title}</h3>
        <Button type="button" variant="outline" onClick={() => void refresh()}>
          {t.refresh}
        </Button>
      </div>
      {replies.map((reply) => (
        <article className="grid min-w-0 gap-2 rounded-md border p-3 text-sm" key={reply.id}>
          <div className="flex flex-wrap gap-2">
            <strong>{t.status[reply.status]}</strong>
            <time dateTime={reply.approvedAt}>{formatInstant(reply.approvedAt, locale)}</time>
          </div>
          {reply.reason && <p>{t.reason[reply.reason]}</p>}
          <p className="break-all">
            {t.to} {reply.to}
          </p>
          <p className="whitespace-pre-wrap break-words">{reply.body}</p>
          {reply.canRecover && (
            <Button
              className="w-fit"
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => update.mutate(reply.id)}
            >
              {t.recover}
            </Button>
          )}
        </article>
      ))}
      {displayedStatus && <p className="text-sm text-muted-foreground">{displayedStatus}</p>}
      {paused && (
        <p role="status" className="text-sm">
          {t.paused}
        </p>
      )}
      {!paused && !addressing && (
        <p role="status" className="text-sm">
          {t.unavailable}
        </p>
      )}
      {!fresh && (
        <p role="status" className="text-sm">
          {t.stale}
        </p>
      )}
      {notice && (
        <p role="alert" className="border-l-2 border-destructive pl-3">
          {notice}
        </p>
      )}
      {addressing && !paused && (
        <div className="grid gap-2">
          <Label htmlFor="customer-email-reply">{t.body}</Label>
          <Textarea
            id="customer-email-reply"
            value={body}
            maxLength={20_000}
            onChange={(event) => setBody(event.target.value)}
          />
          <Button
            className="w-fit"
            type="button"
            disabled={!canSend || !body.trim()}
            onClick={() => {
              if (
                !confirmation ||
                confirmation.body !== body ||
                confirmation.version !== version ||
                confirmation.from !== addressing.from ||
                confirmation.to !== addressing.to ||
                confirmation.subject !== addressing.subject
              ) {
                setConfirmation({
                  ...addressing,
                  body,
                  version,
                  idempotencyKey: crypto.randomUUID(),
                });
              }
              setNotice("");
              setReview(true);
            }}
          >
            {t.review}
          </Button>
        </div>
      )}
      {confirmation && (
        <AlertDialog open={review} onOpenChange={setReview}>
          <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
            <AlertDialogHeader>
              <AlertDialogTitle>{t.confirmTitle}</AlertDialogTitle>
              <AlertDialogDescription>{t.confirmDescription}</AlertDialogDescription>
            </AlertDialogHeader>
            <dl className="grid min-w-0 gap-2 text-sm">
              <div>
                <dt className="font-semibold">{t.from}</dt>
                <dd className="break-all">{confirmation.from}</dd>
              </div>
              <div>
                <dt className="font-semibold">{t.to}</dt>
                <dd className="break-all">{confirmation.to}</dd>
              </div>
              <div>
                <dt className="font-semibold">{t.subject}</dt>
                <dd className="break-words">{confirmation.subject}</dd>
              </div>
              <div>
                <dt className="font-semibold">{t.body}</dt>
                <dd
                  className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded border p-2"
                  tabIndex={0}
                >
                  {confirmation.body}
                </dd>
              </div>
            </dl>
            {notice && <p role="alert">{notice}</p>}
            <AlertDialogFooter>
              <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
              <AlertDialogAction
                disabled={!canSend || confirmation.version !== actualVersion || update.isPending}
                onClick={(event) => {
                  event.preventDefault();
                  update.mutate(confirmation);
                }}
              >
                {t.send}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}
