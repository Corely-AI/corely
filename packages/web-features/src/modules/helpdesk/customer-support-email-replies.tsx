import { useEffect, useRef, useState } from "react";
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
import { CustomerSupportProposal } from "./customer-support-proposal";
import copy from "./locales/customer-support-email-reply-copy.json";
import { SupportEmailCcField } from "./support-email-cc-field";

const catalogs: Partial<Record<string, typeof copy.en>> = copy;

export function CustomerSupportEmailReplies({
  client,
  scope,
  id,
  locale,
  version,
  conversationReady,
}: {
  client: CustomerSupportClient;
  scope: string;
  id: string;
  locale: string;
  version: number;
  conversationReady: boolean;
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
  const proposalQuery = useQuery({
    ...privateCustomerQuery,
    queryKey: customerSupportKeys.review(scope, id),
    queryFn: ({ signal }) => client.review(id, signal),
  });
  const versions = useRef({ ticket: version, replies: query.data?.replies });
  useEffect(() => {
    const ticketChanged = versions.current.ticket !== version;
    const repliesChanged = versions.current.replies !== query.data?.replies;
    versions.current = { ticket: version, replies: query.data?.replies };
    if (ticketChanged) {
      void cache.invalidateQueries({ queryKey: customerSupportKeys.emailReplies(scope, id) });
    }
    if (ticketChanged || repliesChanged) {
      void cache.invalidateQueries({ queryKey: customerSupportKeys.review(scope, id) });
    }
  }, [cache, scope, id, version, query.data?.replies]);
  const [body, setBody] = useState("");
  const [ccOverride, setCcOverride] = useState<string[]>();
  const [ccPending, setCcPending] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmSupportEmailReply>();
  const [proposalRevision, setProposalRevision] = useState<number>();
  const [review, setReview] = useState(false);
  const [notice, setNotice] = useState("");
  const [acknowledging, setAcknowledging] = useState<string>();

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey }),
      cache.invalidateQueries({ queryKey: customerSupportKeys.review(scope, id) }),
      cache.invalidateQueries({ queryKey: customerSupportKeys.detail(scope, id) }),
      cache.invalidateQueries({ queryKey: customerSupportKeys.lists(scope) }),
    ]);
  }

  const update = useMutation({
    mutationFn: (
      command:
        | { confirmation: ConfirmSupportEmailReply; reviewRevision?: number }
        | { replyId: string; action: "recover" | "acknowledge" }
    ) => {
      if ("action" in command) {
        return command.action === "recover"
          ? client.recoverEmailReply(id, command.replyId)
          : client.acknowledgeEmailReplyUncertainty(id, command.replyId);
      }
      if (command.reviewRevision === undefined) {
        return client.approveEmailReply(id, command.confirmation);
      }
      return client.reviewCommand(id, {
        action: "approve",
        ticketVersion: command.confirmation.version,
        reviewRevision: command.reviewRevision,
        confirmation: command.confirmation,
      });
    },
    onSuccess: async (_result, command) => {
      if (!("action" in command)) {
        setReview(false);
        setConfirmation(undefined);
        setProposalRevision(undefined);
        setCcOverride(undefined);
        if (command.reviewRevision === undefined) {
          setBody("");
        }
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
  if (!query.data && query.isError) {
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
  const savedCc = proposalQuery.data?.review?.ccOverride;
  const cc = ccOverride ?? savedCc ?? query.data.defaultCc ?? [];
  const blocked = replies.some(
    ({ status, reason, to, canReplace }) =>
      (status === "PENDING" && !canReplace) ||
      status === "ACCEPTED" ||
      status === "UNCERTAIN" ||
      (to === addressing?.to && (reason === "BOUNCED" || reason === "COMPLAINED"))
  );
  const fresh = version === actualVersion;
  const canSend = conversationReady && fresh && addressing && !paused && !blocked;
  const displayedStatus = replies.some((reply) => reply.status === "SENT") ? t.nextAction : null;

  function openConfirmation(replyBody: string, revision?: number) {
    if (!canSend || !addressing || ccPending) {
      return;
    }
    if (
      !confirmation ||
      proposalRevision !== revision ||
      confirmation.body !== replyBody ||
      confirmation.version !== version ||
      confirmation.from !== addressing.from ||
      confirmation.to !== addressing.to ||
      confirmation.subject !== addressing.subject ||
      JSON.stringify(confirmation.cc ?? []) !== JSON.stringify(cc)
    ) {
      setConfirmation({
        ...addressing,
        body: replyBody,
        cc,
        version,
        idempotencyKey: crypto.randomUUID(),
      });
    }
    setProposalRevision(revision);
    setNotice("");
    setReview(true);
  }

  return (
    <section aria-label={t.title} className="grid min-w-0 gap-4 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t.title}</h3>
        <Button type="button" variant="outline" onClick={() => void refresh()}>
          {t.refresh}
        </Button>
      </div>
      {addressing && !paused && (
        <SupportEmailCcField
          label={t.cc}
          help={t.ccHelp}
          addLabel={t.addCc}
          removeLabel={t.removeCc}
          clearLabel={t.clearCc}
          invalidLabel={t.invalidCc}
          value={cc}
          onChange={setCcOverride}
          onPendingChange={setCcPending}
          disabled={update.isPending}
        />
      )}
      <CustomerSupportProposal
        client={client}
        scope={scope}
        id={id}
        locale={locale}
        version={version}
        canSend={Boolean(canSend) && !ccPending}
        ccOverride={ccOverride}
        query={proposalQuery}
        onConfirm={openConfirmation}
      />
      {replies.map((reply) => (
        <article className="grid min-w-0 gap-2 rounded-md border p-3 text-sm" key={reply.id}>
          <div className="flex flex-wrap gap-2">
            <strong>{t.status[reply.status]}</strong>
            <time dateTime={reply.approvedAt}>{formatInstant(reply.approvedAt, locale)}</time>
          </div>
          {reply.canReplace && !paused ? (
            <p>{t.replacePausedApproval}</p>
          ) : (
            reply.reason && <p>{t.reason[reply.reason]}</p>
          )}
          <p className="break-all">
            {t.to} {reply.to}
          </p>
          {!!reply.cc?.length && (
            <p className="break-all">
              {t.cc} {reply.cc.join(", ")}
            </p>
          )}
          <p className="whitespace-pre-wrap break-words">{reply.body}</p>
          {reply.canRecover && (
            <Button
              className="w-fit"
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => update.mutate({ replyId: reply.id, action: "recover" })}
            >
              {t.recover}
            </Button>
          )}
          {reply.canAcknowledgeUncertainty && (
            <Button
              className="w-fit"
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => setAcknowledging(reply.id)}
            >
              {t.acknowledge}
            </Button>
          )}
          {reply.uncertaintyAcknowledgedAt && <p>{t.uncertaintyAcknowledged}</p>}
          {!reply.canRecover &&
            !!reply.cc?.length &&
            (reply.status === "ACCEPTED" || reply.status === "UNCERTAIN") && (
              <p>{t.recipientConfirmation}</p>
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
            disabled={!canSend || ccPending || !body.trim()}
            onClick={() => openConfirmation(body)}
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
                <dt className="font-semibold">{t.cc}</dt>
                <dd className="break-all">
                  {confirmation.cc?.length ? confirmation.cc.join(", ") : t.noCc}
                </dd>
                {!!confirmation.cc?.length && (
                  <dd className="text-muted-foreground">{t.ccVisibility}</dd>
                )}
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
                disabled={
                  !canSend ||
                  ccPending ||
                  confirmation.version !== actualVersion ||
                  update.isPending ||
                  JSON.stringify(confirmation.cc ?? []) !== JSON.stringify(cc)
                }
                onClick={(event) => {
                  event.preventDefault();
                  update.mutate({ confirmation, reviewRevision: proposalRevision });
                }}
              >
                {t.send}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      <AlertDialog
        open={Boolean(acknowledging)}
        onOpenChange={(open) => {
          if (!open) {
            setAcknowledging(undefined);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.acknowledge}</AlertDialogTitle>
            <AlertDialogDescription>{t.acknowledgeDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                acknowledging && update.mutate({ action: "acknowledge", replyId: acknowledging })
              }
            >
              {t.acknowledge}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
