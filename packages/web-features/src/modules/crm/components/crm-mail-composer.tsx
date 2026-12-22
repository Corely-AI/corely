import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Input,
  Label,
  Textarea,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import { CrmRecordPicker } from "./crm-record-picker";
import {
  CrmNoReplyReminderHoursSchema,
  type CrmMailRecordTarget,
  type CrmMailDeliveryReceipt,
  type LeadReplyPreviewProof,
} from "@corely/contracts";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmScopeSignal, useCrmSearchScope } from "../hooks/use-crm-favorites";
import { ImportError } from "./crm-import-ui";
export function CrmMailComposer({
  mailboxId,
  target,
  recipient,
  recipientPartyId,
  replyActivityId,
  replySubject,
  initialText,
  leadReplyPreview,
  recoveryOnly = false,
  onRecorded,
  onBusyChange,
  onDraftChange,
  onRecoveryChange,
  mailboxUnavailable = false,
  requireRecipientParty = false,
}: {
  mailboxId: string;
  target?: CrmMailRecordTarget;
  recipient?: string;
  recipientPartyId?: string;
  replyActivityId?: string;
  replySubject?: string;
  initialText?: string;
  leadReplyPreview?: LeadReplyPreviewProof;
  recoveryOnly?: boolean;
  onRecorded: () => void;
  onBusyChange?: (busy: boolean) => void;
  onDraftChange?: (hasDraft: boolean) => void;
  onRecoveryChange?: (needsRecovery: boolean) => void;
  mailboxUnavailable?: boolean;
  requireRecipientParty?: boolean;
}) {
  const { t } = useTranslation(),
    signal = useCrmScopeSignal();
  const { key } = useCrmSearchScope();
  const [to, setTo] = useState(recipient ?? ""),
    [subject, setSubject] = useState(replySubject ?? ""),
    [text, setText] = useState(initialText ?? "");
  const [reminderHours, setReminderHours] = useState("");
  const defaultParty = recipientPartyId
    ? { type: "party" as const, id: recipientPartyId }
    : undefined;
  const [recipientParty, setRecipientParty] = useState<CrmMailRecordTarget | undefined>(
    defaultParty
  );
  const contact = useQuery({
    queryKey: key("board-outreach-recipient", recipientParty?.id),
    queryFn: () => crmIdentitiesApi.get(recipientParty?.id ?? ""),
    enabled: requireRecipientParty && !!recipientParty?.id,
    meta: { persist: false },
    retry: false,
  });
  const address = requireRecipientParty ? (contact.isError ? "" : (contact.data?.email ?? "")) : to;
  const linkedRecipient =
    target?.type === "deal" && address.trim().toLowerCase() === recipient?.trim().toLowerCase()
      ? recipientPartyId
      : undefined;
  const [prefill, setPrefill] = useState({ recipient, recipientPartyId });
  const [attempted, setAttempted] = useState(false);
  const [nonce, setNonce] = useState(() => crypto.randomUUID());
  const [receipt, setReceipt] = useState<CrmMailDeliveryReceipt>(),
    [open, setOpen] = useState(false),
    [restart, setRestart] = useState(false);
  const input = () => ({
    mailboxId,
    target,
    replyActivityId,
    leadReplyPreview,
    recipientPartyId: recipientParty?.id ?? linkedRecipient,
    noReplyReminderHours: reminderHours
      ? CrmNoReplyReminderHoursSchema.parse(Number(reminderHours))
      : undefined,
    to: address.split(/[\s,;]+/).filter(Boolean),
    subject: subject.trim(),
    text,
    idempotencyKey: nonce,
  });
  const [reviewedDraft, setReviewedDraft] = useState<ReturnType<typeof input>>();
  const displayedAddress = reviewedDraft?.to.join(", ") ?? address;
  const review = useMutation({
    mutationFn: async () => {
      const draft = input();
      return { result: await crmMailApi.review(draft, signal()), draft };
    },
    onSuccess: ({ result, draft }) => {
      setReviewedDraft(draft);
      setReceipt(result);
      setOpen(true);
    },
  });
  const status = useMutation({
    mutationFn: () => crmMailApi.status(mailboxId, nonce, signal()),
    onSuccess: (current) => {
      setReceipt(current);
      if (leadReplyPreview && current.state === "PREPARED" && current.attempts === 0) {
        setAttempted(false);
      }
    },
  });
  const send = useMutation({
    mutationFn: async (draft: ReturnType<typeof input>) => {
      const delivery = { ...draft, approved: true, expectedReceiptVersion: receipt?.version };
      if (draft.leadReplyPreview && receipt?.state === "ACCEPTED") {
        return crmMailApi.finishLeadReply(
          { ...delivery, leadReplyPreview: draft.leadReplyPreview },
          signal()
        );
      }
      return (await crmMailApi.send(delivery, signal())).receipt;
    },
    onSuccess: (current) => {
      setReceipt(current);
      onRecorded();
    },
    onError: () => status.mutate(),
  });
  const busy = review.isPending || send.isPending || status.isPending;
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const needsRecovery = attempted && receipt?.state !== "RECORDED";
  useEffect(() => onRecoveryChange?.(needsRecovery), [needsRecovery, onRecoveryChange]);
  const hasDraft =
    !!receipt ||
    !!text ||
    !!reminderHours ||
    subject !== (replySubject ?? "") ||
    to !== (prefill.recipient ?? "") ||
    recipientParty?.id !== prefill.recipientPartyId;
  useEffect(() => {
    if (busy || hasDraft) {
      return;
    }
    if (prefill.recipient === recipient && prefill.recipientPartyId === recipientPartyId) {
      return;
    }
    setPrefill({ recipient, recipientPartyId });
    setTo(recipient ?? "");
    setRecipientParty(recipientPartyId ? { type: "party", id: recipientPartyId } : undefined);
  }, [busy, hasDraft, prefill, recipient, recipientPartyId]);
  useEffect(() => onDraftChange?.(hasDraft), [hasDraft, onDraftChange]);
  const reset = () => {
    setReceipt(undefined);
    setReviewedDraft(undefined);
    setAttempted(false);
    setPrefill({ recipient, recipientPartyId });
    setNonce(crypto.randomUUID());
    setOpen(false);
    setRestart(false);
    setTo(recipient ?? "");
    setRecipientParty(defaultParty);
    setReminderHours("");
    setSubject(replySubject ?? "");
    setText("");
    review.reset();
    send.reset();
    status.reset();
  };
  const restartDialog = (
    <Dialog open={restart} onOpenChange={setRestart}>
      <DialogContent closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>{t("crm.mail.newMessage")}</DialogTitle>
          <DialogDescription>{t("crm.mail.newMessageWarning")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setRestart(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="accent" onClick={reset}>
            {t("crm.mail.startNew")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  if (recoveryOnly) {
    if (!needsRecovery && !busy && receipt?.state !== "RECORDED") {
      return null;
    }
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("crm.leadReply.deliveryRecovery")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {receipt && <p role="status">{t("crm.mail.states." + receipt.state)}</p>}
          {(status.isError || send.isError) && (
            <p role="alert">{t("crm.leadReply.recoveryUnavailable")}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {receipt?.state === "ACCEPTED" && reviewedDraft && (
              <Button disabled={busy || status.isError} onClick={() => send.mutate(reviewedDraft)}>
                {t("crm.mail.finishRecording")}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => status.mutate()}>
              {t("crm.mail.refreshStatus")}
            </Button>
            {needsRecovery && (
              <Button variant="ghost" disabled={busy} onClick={() => setRestart(true)}>
                {t("crm.mail.newMessage")}
              </Button>
            )}
          </div>
        </CardContent>
        {restartDialog}
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t(replyActivityId ? "crm.outreach.reply" : "crm.mail.compose")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("crm.mail.draftHelp")}</p>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !mailboxUnavailable &&
              !receipt &&
              !busy &&
              (!requireRecipientParty || address.trim())
            ) {
              review.mutate();
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="mail-to">{t("crm.mail.to")}</Label>
            <Input
              id="mail-to"
              type="email"
              multiple
              required
              value={displayedAddress}
              readOnly={!!replyActivityId || requireRecipientParty}
              onChange={(event) => {
                setTo(event.target.value);
                setRecipientParty(undefined);
              }}
              disabled={!!receipt || busy}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-subject">{t("crm.mail.subject")}</Label>
            <Input
              id="mail-subject"
              required
              maxLength={300}
              value={subject}
              readOnly={!!replyActivityId}
              onChange={(event) => setSubject(event.target.value)}
              disabled={!!receipt || busy}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-body">{t("crm.mail.body")}</Label>
            <Textarea
              id="mail-body"
              rows={7}
              maxLength={32768}
              required
              value={text}
              onChange={(event) => setText(event.target.value)}
              disabled={!!receipt || busy}
            />
          </div>
          {target && target.type !== "party" && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("crm.outreach.recipientContact")}</legend>
              <CrmRecordPicker
                peopleOnly
                value={recipientParty}
                onChange={setRecipientParty}
                onClear={() => setRecipientParty(undefined)}
                disabled={!!receipt || busy}
              />
              {requireRecipientParty && !recipientParty && (
                <p className="text-sm text-muted-foreground">{t("crm.board.chooseRecipient")}</p>
              )}
              {requireRecipientParty && contact.isError && <ImportError error={contact.error} />}
              {requireRecipientParty && contact.isSuccess && !address && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("crm.board.recipientHasNoEmail")}
                </p>
              )}
            </fieldset>
          )}
          {target?.type === "lead" && (
            <div className="space-y-2">
              <Label htmlFor="mail-reminder-hours">{t("crm.outreach.reminderHours")}</Label>
              <Input
                id="mail-reminder-hours"
                type="number"
                min={CrmNoReplyReminderHoursSchema.minValue ?? 1}
                max={CrmNoReplyReminderHoursSchema.maxValue ?? 720}
                step={1}
                inputMode="numeric"
                value={reminderHours}
                onChange={(event) => setReminderHours(event.target.value)}
                disabled={!!receipt || busy}
                aria-describedby="mail-reminder-help"
              />
              <p id="mail-reminder-help" className="text-sm text-muted-foreground">
                {t("crm.outreach.reminderHelp")}
              </p>
            </div>
          )}
          {review.isError && <ImportError error={review.error} />}
          <div className="flex flex-wrap gap-2">
            {!receipt ? (
              <Button
                type="submit"
                variant="accent"
                disabled={busy || mailboxUnavailable || (requireRecipientParty && !address.trim())}
              >
                {t("crm.mail.review")}
              </Button>
            ) : (
              <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(true)}>
                {t("crm.mail.showReview")}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => (needsRecovery || receipt?.attempts ? setRestart(true) : reset())}
            >
              {t("crm.mail.newMessage")}
            </Button>
          </div>
        </form>
        <Dialog
          open={open}
          onOpenChange={(value) => {
            if (!busy) {
              setOpen(value);
            }
          }}
        >
          <DialogContent
            closeLabel={t("common.close")}
            className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
          >
            <DialogHeader>
              <DialogTitle>{t("crm.mail.review")}</DialogTitle>
              <DialogDescription>{t("crm.mail.reviewHelp")}</DialogDescription>
            </DialogHeader>
            <dl className="space-y-3 break-words text-sm">
              <div>
                <dt className="text-muted-foreground">{t("crm.mail.to")}</dt>
                <dd>{displayedAddress}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("crm.mail.subject")}</dt>
                <dd className="font-medium">{subject}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("crm.mail.body")}</dt>
                <dd className="whitespace-pre-wrap">{text}</dd>
              </div>
              {reminderHours && (
                <div>
                  <dt className="text-muted-foreground">{t("crm.outreach.reminderHours")}</dt>
                  <dd>{t("crm.outreach.reminderReview", { count: Number(reminderHours) })}</dd>
                </div>
              )}
            </dl>
            {receipt && (
              <div role="status" className="rounded-lg border bg-muted p-3 space-y-2 text-sm">
                <p className="font-medium">{t("crm.mail.states." + receipt.state)}</p>
                <p>
                  {t(
                    receipt.state === "RECORDED" || receipt.state === "ACCEPTED"
                      ? "crm.mail.acceptedHelp"
                      : receipt.state === "UNCERTAIN"
                        ? "crm.mail.uncertainHelp"
                        : "crm.mail.statusHelp"
                  )}
                </p>
              </div>
            )}
            {send.isError && <ImportError error={send.error} />}
            {status.isError && <ImportError error={status.error} />}
            <div className="flex flex-wrap gap-2">
              {receipt?.canRetry && reviewedDraft && (
                <Button
                  variant="accent"
                  disabled={busy || mailboxUnavailable}
                  onClick={() => {
                    if (mailboxUnavailable || busy) {
                      return;
                    }
                    setAttempted(true);
                    onRecoveryChange?.(true);
                    send.mutate(reviewedDraft);
                  }}
                >
                  {t(
                    receipt.state === "PREPARED"
                      ? "crm.mail.approveSend"
                      : receipt.state === "ACCEPTED"
                        ? "crm.mail.finishRecording"
                        : "crm.mail.retrySame"
                  )}
                </Button>
              )}
              {receipt && (
                <Button variant="outline" disabled={busy} onClick={() => status.mutate()}>
                  {t("crm.mail.refreshStatus")}
                </Button>
              )}
              <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
                {t("common.close")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        {restartDialog}
      </CardContent>
    </Card>
  );
}
