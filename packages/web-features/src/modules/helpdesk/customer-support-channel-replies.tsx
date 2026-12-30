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
import {
  customerSupportKeys,
  privateCustomerQuery,
  type CustomerSupportClient,
} from "./customer-support-client";
import { isDenied } from "./ticket-list-shared";
import { CustomerSupportProposal } from "./customer-support-proposal";

type Reply = { idempotencyKey: string; version: number; body: string; reviewRevision?: number };
type Moderate = { action: "release" | "dismiss"; messageId: string; version: number };

export function CustomerSupportChannelReplies({
  client,
  scope,
  id,
  version,
  locale,
}: {
  client: CustomerSupportClient;
  scope: string;
  id: string;
  version: number;
  locale: string;
}) {
  const cache = useQueryClient();
  const key = [...customerSupportKeys.detail(scope, id), "channel"];
  const [offset, setOffset] = useState(0);
  const query = useQuery({
    ...privateCustomerQuery,
    queryKey: [...key, offset],
    queryFn: () => client.channelConversation(id, { after: offset }),
  });
  const proposalKey = customerSupportKeys.review(scope, id);
  const proposal = useQuery({
    ...privateCustomerQuery,
    queryKey: proposalKey,
    queryFn: ({ signal }) => client.review(id, signal),
  });
  const [body, setBody] = useState("");
  const [decision, setDecision] = useState<Reply | Moderate>();
  const [confirm, setConfirm] = useState(false);
  const refresh = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: customerSupportKeys.detail(scope, id) }),
      cache.invalidateQueries({ queryKey: proposalKey }),
    ]);
  };
  const update = useMutation({
    mutationFn: (command: Reply | Moderate) => {
      if ("action" in command) {
        return client.moderateChannelMessage(id, command.messageId, {
          action: command.action,
          version: command.version,
        });
      }
      const { reviewRevision, ...confirmation } = command;
      return reviewRevision === undefined
        ? client.approveChannelReply(id, confirmation)
        : client.reviewCommand(id, {
            action: "approve-channel",
            reviewRevision,
            ticketVersion: confirmation.version,
            confirmation,
          });
    },
    onSuccess: async (_, command) => {
      if (!("action" in command)) setBody("");
      setConfirm(false);
      setDecision(undefined);
      await refresh();
    },
    onError: () => {
      void refresh();
    },
  });
  if (query.error && isDenied(query.error)) return null;
  const current = query.data?.thread.version === version;
  const available = current && query.data?.thread.status === "OPEN";
  const review = (text: string, reviewRevision?: number) => {
    if (
      !decision ||
      "action" in decision ||
      decision.version !== version ||
      decision.body !== text ||
      decision.reviewRevision !== reviewRevision
    ) {
      setDecision({ idempotencyKey: crypto.randomUUID(), body: text, version, reviewRevision });
    }
    setConfirm(true);
  };
  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Customer conversation">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold">Customer conversation</h3>
        <Button type="button" variant="outline" onClick={() => void refresh()}>
          Refresh
        </Button>
      </div>
      {query.isPending && <p role="status">Loading conversation…</p>}
      {query.isError && <p role="alert">Could not load the conversation.</p>}
      {query.data?.messages.map((message) => (
        <article
          className="grid gap-2 rounded border p-3 text-sm [overflow-wrap:anywhere]"
          key={message.id}
        >
          <strong>{message.direction === "INBOUND" ? "Customer" : "Support"}</strong>
          <p className="whitespace-pre-wrap">
            {message.state === "DISMISSED" ? "Message dismissed." : message.body}
          </p>
          {message.state === "PENDING_REVIEW" && (
            <div className="flex flex-wrap gap-2">
              <span className="basis-full">Message needs intake review.</span>
              {(["release", "dismiss"] as const).map((action) => (
                <Button
                  key={action}
                  type="button"
                  variant="outline"
                  disabled={!current || update.isPending}
                  onClick={() => {
                    setDecision({ action, messageId: message.id, version });
                    setConfirm(true);
                  }}
                >
                  {action === "release" ? "Release message" : "Dismiss message"}
                </Button>
              ))}
            </div>
          )}
        </article>
      ))}
      {offset > 0 && (
        <Button variant="outline" onClick={() => setOffset(0)}>
          First messages
        </Button>
      )}
      {query.data?.nextAfter != null && (
        <Button variant="outline" onClick={() => setOffset(query.data?.nextAfter ?? 0)}>
          More messages
        </Button>
      )}
      <CustomerSupportProposal
        client={client}
        scope={scope}
        id={id}
        locale={locale}
        version={version}
        canSend={
          Boolean(available) &&
          (
            proposal.data?.review?.proposal.editedBody ??
            proposal.data?.review?.proposal.originalBody ??
            ""
          ).length <= 4000
        }
        query={proposal}
        onConfirm={review}
      />
      {query.data && (
        <div className="grid gap-2">
          <Label htmlFor="support-channel-reply">Reply in the conversation</Label>
          <Textarea
            id="support-channel-reply"
            value={body}
            maxLength={4000}
            onChange={(event) => setBody(event.target.value)}
          />
          <Button
            type="button"
            className="w-fit"
            disabled={!available || !body.trim() || update.isPending}
            onClick={() => review(body.trim())}
          >
            Review reply
          </Button>
        </div>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {decision && "action" in decision
                ? "Confirm intake decision"
                : "Confirm conversation reply"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {decision && "action" in decision
                ? "Apply the review decision to this customer message."
                : "The customer will see this reply in their own conversation."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {decision && "body" in decision && (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{decision.body}</p>
          )}
          {update.isError && (
            <p role="alert">The conversation may have changed. Refresh and review it again.</p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!current || decision?.version !== version || update.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (decision) update.mutate(decision);
              }}
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
