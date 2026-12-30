import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupportEmailReviewCommand } from "@corely/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  LoadingSkeleton,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  customerSupportKeys,
  customerSupportPath,
  privateCustomerQuery,
} from "./customer-support-client";
import { customerSupportCopy, customerSupportStatusCopy } from "./customer-support-copy";
import { customerEmailCopy } from "./customer-support-email-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { formatInstant, helpdeskErrorKind } from "./helpdesk-copy";
import { isDenied } from "./ticket-list-shared";

type ReviewAction = { id: string; input: SupportEmailReviewCommand };

export function CustomerSupportEmailIntake({ client, scope, locale }: CustomerSupportViewProps) {
  const c = customerEmailCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const [page, setPage] = useState(1);
  const [confirmation, setConfirmation] = useState<ReviewAction>();
  const [success, setSuccess] = useState("");
  const actionTrigger = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  const listKey = customerSupportKeys.emailIntake(scope);
  const query = useQuery({
    ...privateCustomerQuery,
    queryKey: [...listKey, page],
    queryFn: ({ signal }) => client.emailIntake(page, signal),
  });
  const update = useMutation({
    mutationFn: ({ id, input }: ReviewAction) => client.reviewEmail(id, input),
    onSuccess: (_, { input }) => {
      setSuccess(input.action === "dismiss" ? c.dismissed : c.queued);
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({ queryKey: customerSupportKeys.lists(scope) });
    },
    onError: () => void query.refetch(),
  });
  const denied = query.isError && isDenied(query.error);
  const confirmationCopy = {
    dismiss: { title: c.dismiss, description: c.dismissConfirm },
    release: { title: c.release, description: c.releaseConfirm },
    "continue-without-unavailable-attachments": {
      title: c.continueWithoutAttachments,
      description: c.continueWithoutAttachmentsConfirm,
    },
  };
  const confirmAction =
    confirmation && confirmation.input.action !== "retry"
      ? confirmationCopy[confirmation.input.action]
      : undefined;
  const run = (action: ReviewAction) => {
    setSuccess("");
    update.mutate(action);
  };
  return (
    <PageLayout>
      <PageHeader
        title={c.title}
        back={{ label: customerSupportCopy(locale).queue, to: customerSupportPath }}
        actions={
          !denied && (
            <Button
              type="button"
              ref={refresh}
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {c.refresh}
            </Button>
          )
        }
      />
      {query.isPending && <LoadingSkeleton variant="list" label={t.loading} />}
      {query.isError && <p role="alert">{t.errors[helpdeskErrorKind(query.error)]}</p>}
      {update.isError && !query.isError && (
        <p role="alert">{t.errors[helpdeskErrorKind(update.error)]}</p>
      )}
      {success && <p role="status">{success}</p>}
      {!query.isError && query.data?.items.length === 0 && <p>{c.empty}</p>}
      {!query.isError && query.data && (
        <ul className="divide-y rounded-lg border bg-card">
          {query.data.items.map((receipt) => (
            <li className="grid min-w-0 gap-3 p-4" key={receipt.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="break-all font-semibold">
                  {receipt.message?.subject || c.noSubject}
                </h2>
                <Badge variant="outline">{c.status[receipt.status]}</Badge>
              </div>
              <time className="text-sm text-muted-foreground" dateTime={receipt.receivedAt}>
                {formatInstant(receipt.receivedAt, locale)}
              </time>
              {receipt.reason && <p className="text-sm">{c.reason[receipt.reason]}</p>}
              {receipt.message ? (
                <div className="space-y-2 break-words text-sm">
                  <p>
                    {receipt.message.from?.email ?? c.unknownSender} ·{" "}
                    {receipt.message.senderVerified ? c.verified : c.unverified}
                  </p>
                  {receipt.message.excerpt && (
                    <p className="whitespace-pre-wrap">{receipt.message.excerpt}</p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{c.noMessage}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {(receipt.status === "FAILED" ||
                  receipt.status === "PAUSED" ||
                  receipt.reason === "PROCESSING_STALLED") && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={update.isPending}
                    onClick={() =>
                      run({
                        id: receipt.id,
                        input: { revision: receipt.revision, action: "retry" },
                      })
                    }
                  >
                    {c.retryIntake}
                  </Button>
                )}
                {receipt.status === "FAILED" && receipt.reason === "ATTACHMENT_UNAVAILABLE" && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={update.isPending}
                    onClick={(event) => {
                      actionTrigger.current = event.currentTarget;
                      setConfirmation({
                        id: receipt.id,
                        input: {
                          revision: receipt.revision,
                          action: "continue-without-unavailable-attachments",
                        },
                      });
                    }}
                  >
                    {c.continueWithoutAttachments}
                  </Button>
                )}
                {receipt.status === "QUARANTINED" && (
                  <>
                    {receipt.message?.from && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={update.isPending}
                        onClick={(event) => {
                          actionTrigger.current = event.currentTarget;
                          setConfirmation({
                            id: receipt.id,
                            input: { revision: receipt.revision, action: "release" },
                          });
                        }}
                      >
                        {c.release}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={update.isPending}
                      onClick={(event) => {
                        actionTrigger.current = event.currentTarget;
                        setConfirmation({
                          id: receipt.id,
                          input: { revision: receipt.revision, action: "dismiss" },
                        });
                      }}
                    >
                      {c.dismiss}
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!query.isError && (page > 1 || query.data?.hasMore) && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={page === 1 || query.isFetching}
            onClick={() => setPage(page - 1)}
          >
            {c.previous}
          </Button>
          <Button
            variant="outline"
            disabled={!query.data?.hasMore || query.isFetching}
            onClick={() => setPage(page + 1)}
          >
            {c.next}
          </Button>
        </div>
      )}
      <AlertDialog
        open={Boolean(confirmation)}
        onOpenChange={(open) => !open && setConfirmation(undefined)}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = actionTrigger.current;
            (trigger?.isConnected && !trigger.disabled ? trigger : refresh.current)?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmAction?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmAction?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirmation && run(confirmation)}>
              {confirmAction?.title}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageLayout>
  );
}
