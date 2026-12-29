import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  LoadingSkeleton,
  Skeleton,
} from "@corely/ui";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmSelect } from "./crm-select";

export function CrmSendDraft({ draftId, onSent }: { draftId: string; onSent: () => void }) {
  const { t } = useTranslation();
  const { key, permissions } = useCrmSearchScope();
  const permitted = [
    "crm.mail.send",
    "crm.deals.read",
    "crm.activities.read",
    "crm.activities.manage",
    "party.customers.read",
  ].every((permission) => hasPermission(permissions.data?.permissions, permission));
  const [open, setOpen] = useState(false);
  const [selectedMailbox, setSelectedMailbox] = useState<string>();
  const mailboxes = useQuery({
    queryKey: key("mailboxes", "accessible"),
    queryFn: ({ signal }) => crmMailApi.list(false, signal),
    enabled: open && permitted,
    meta: { persist: false },
  });
  const options = (mailboxes.data?.items ?? [])
    .filter(({ canSend }) => canSend)
    .map(({ id, address }) => ({ value: id, label: address }));
  const mailboxId =
    options.find((option) => option.value === selectedMailbox)?.value ?? options[0]?.value;
  const review = useMutation({
    mutationFn: (id: string) => crmMailApi.reviewDraft(id, draftId),
    onSuccess: ({ receipt }) => {
      if (receipt.state === "RECORDED") {
        onSent();
        setOpen(false);
      }
    },
  });
  const preview = review.data;
  const reviewedMailbox = review.variables;
  const status = useMutation({
    mutationFn: ({ id, messageKey }: { id: string; messageKey: string }) =>
      crmMailApi.status(id, messageKey),
    onSuccess: (receipt) => {
      if (receipt.state === "RECORDED") {
        onSent();
        setOpen(false);
      }
    },
  });
  const receipt = status.data ?? preview?.receipt;
  const message =
    preview && "from" in preview && receipt?.state !== "ACCEPTED" && receipt?.state !== "RECORDED"
      ? preview
      : undefined;
  const delivery = useMutation({
    mutationFn: (approval: { id: string; messageKey: string; version: number }) =>
      crmMailApi.sendDraft(approval.id, draftId, {
        approved: true,
        idempotencyKey: approval.messageKey,
        expectedReceiptVersion: approval.version,
      }),
    onSuccess: () => {
      onSent();
      setOpen(false);
    },
  });
  const busy = review.isPending || delivery.isPending || status.isPending;

  if (!permitted) {
    return null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          if (!value) {
            review.reset();
            status.reset();
            delivery.reset();
          }
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {t("crm.mail.sendDraft")}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={t("common.close")}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{t("crm.mail.sendDraft")}</DialogTitle>
          <DialogDescription>
            {t(receipt?.state === "ACCEPTED" ? "crm.mail.finishDraftHelp" : "crm.mail.reviewHelp")}
          </DialogDescription>
        </DialogHeader>
        {mailboxes.isPending ? (
          <LoadingSkeleton label={t("common.loading")}>
            <div className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-11 w-32" />
            </div>
          </LoadingSkeleton>
        ) : mailboxes.isError ? (
          <Button variant="outline" onClick={() => void mailboxes.refetch()}>
            {t("common.retry")}
          </Button>
        ) : !mailboxId ? (
          <p role="alert">{t("crm.mail.noDraftMailbox")}</p>
        ) : (
          <CrmSelect
            id={`draft-mailbox-${draftId}`}
            aria-label={t("crm.mail.mailbox")}
            value={mailboxId}
            options={options}
            disabled={busy || !!preview}
            onValueChange={(id) => {
              setSelectedMailbox(id);
              review.reset();
            }}
          />
        )}
        {!preview && mailboxId && (
          <Button disabled={busy} onClick={() => review.mutate(mailboxId)}>
            {t("crm.mail.review")}
          </Button>
        )}
        {preview && receipt && reviewedMailbox && (
          <>
            {message && (
              <dl className="space-y-2 break-words text-sm">
                <div>
                  <dt>{t("crm.outreach.from")}</dt>
                  <dd>{message.from}</dd>
                </div>
                <div>
                  <dt>{t("crm.mail.to")}</dt>
                  <dd>{message.to.join(", ")}</dd>
                </div>
                {!!message.cc.length && (
                  <div>
                    <dt>{t("crm.mail.draftCc")}</dt>
                    <dd>{message.cc.join(", ")}</dd>
                  </div>
                )}
                <div>
                  <dt>{t("crm.mail.subject")}</dt>
                  <dd>{message.subject}</dd>
                </div>
                <div>
                  <dt>{t("crm.mail.body")}</dt>
                  <dd className="whitespace-pre-wrap">{message.text}</dd>
                </div>
              </dl>
            )}
            <p role="status" className="text-sm">
              {t("crm.mail.states." + receipt.state)}
            </p>
            <div className="flex flex-wrap gap-2">
              {receipt.canRetry && (!delivery.isError || status.isSuccess) && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    status.reset();
                    delivery.mutate({
                      id: reviewedMailbox,
                      messageKey: preview.idempotencyKey,
                      version: receipt.version,
                    });
                  }}
                >
                  {t(
                    receipt.state === "ACCEPTED"
                      ? "crm.mail.finishRecording"
                      : receipt.state === "PREPARED"
                        ? "crm.mail.approveSend"
                        : "crm.mail.retrySame"
                  )}
                </Button>
              )}
              {(delivery.isError || receipt.state !== "PREPARED") && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    status.mutate({ id: reviewedMailbox, messageKey: preview.idempotencyKey })
                  }
                >
                  {t("crm.mail.refreshStatus")}
                </Button>
              )}
            </div>
          </>
        )}
        {[review.error, delivery.error, status.error].filter(Boolean).map((error, index) => (
          <p key={index} role="alert" className="text-sm text-destructive">
            {normalizeError(error).detail}
          </p>
        ))}
      </DialogContent>
    </Dialog>
  );
}
