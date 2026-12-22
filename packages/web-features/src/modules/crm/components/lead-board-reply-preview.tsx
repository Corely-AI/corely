import { useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingSkeleton,
} from "@corely/ui";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { useCrmScopeSignal, useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmMailComposer } from "./crm-mail-composer";
import { restoreLeadActionFocus } from "./lead-board";

export function LeadBoardReplyPreview({
  leadId,
  boardSearch,
  canReply,
  onClose,
}: {
  leadId: string;
  boardSearch: string;
  canReply: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { key } = useCrmSearchScope();
  const signal = useCrmScopeSignal();
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const generate = useMutation({
    gcTime: 0,
    mutationFn: () => {
      const language = i18n.language.split("-")[0];
      return crmMailApi.leadReplyPreview(
        leadId,
        language === "vi" || language === "de" ? language : "en",
        signal()
      );
    },
  });
  const result = generate.data;
  const verified = useQuery({
    queryKey: key("lead-reply-preview-verification", leadId, result?.review.proof),
    queryFn: result
      ? ({ signal }) => crmMailApi.verifyLeadReply(leadId, result.review, signal)
      : skipToken,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 10_000,
    refetchOnWindowFocus: "always",
    meta: { persist: false },
  });
  const date = (timestamp: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(timestamp)
    );
  const pending = generate.isPending || (!!result && verified.isPending);
  const stale = !!result && (verified.isError || Date.parse(result.review.expiresAt) <= Date.now());
  const canClose = stale || (!busy && !recovery);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && canClose) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="sm:max-w-2xl max-h-[90dvh]"
        closeLabel={t("common.close")}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreLeadActionFocus(leadId, "reply-preview");
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("crm.leadReply.action")}</DialogTitle>
          <DialogDescription>{t("crm.leadReply.help")}</DialogDescription>
        </DialogHeader>
        {pending && <LoadingSkeleton variant="detail" label={t("common.loading")} />}
        {!pending && (generate.isError || stale) && (
          <p role="alert" className="text-sm">
            {t(stale ? "crm.leadReply.stale" : "crm.leadReply.unavailable")}
          </p>
        )}
        {!pending && (!result || stale) && (
          <Button
            onClick={() => {
              setComposing(false);
              setBusy(false);
              setRecovery(false);
              generate.mutate();
            }}
          >
            {t(result || generate.isError ? "common.retry" : "crm.leadReply.generate")}
          </Button>
        )}
        {result && verified.isSuccess && !stale && !pending && (
          <>
            <section className="space-y-2 break-words">
              <h3 className="font-medium">{t("crm.leadReply.source")}</h3>
              <Link
                className="underline"
                to={{
                  pathname: "/crm/leads/" + encodeURIComponent(leadId),
                  search: boardSearch,
                  hash: "#crm-outreach-" + encodeURIComponent(result.activityId),
                }}
              >
                {result.subject || t("crm.leadReply.openSource")}
              </Link>
              <p className="text-sm">
                {result.sender} · {date(result.at)}
              </p>
              <p className="text-sm">
                {t("crm.leadReply.freshness", {
                  checked: date(result.retrievedAt),
                  expires: date(result.review.expiresAt),
                })}
              </p>
            </section>
            <section className="space-y-2 break-words">
              <h3 className="font-medium">{t("crm.leadReply.summary")}</h3>
              <p className="whitespace-pre-wrap text-sm">{result.summary}</p>
              <p className="text-sm text-muted-foreground">
                {t("crm.leadReply.confidence", {
                  confidence: new Intl.NumberFormat(i18n.language, {
                    style: "percent",
                    maximumFractionDigits: 0,
                  }).format(result.confidence),
                })}
              </p>
            </section>
            {result.suggestion && !composing && (
              <section className="space-y-2 break-words">
                <h3 className="font-medium">{t("crm.leadReply.suggestion")}</h3>
                <p className="whitespace-pre-wrap text-sm">{result.suggestion}</p>
                {canReply && result.canReply && result.replySubject && (
                  <Button onClick={() => setComposing(true)}>{t("crm.leadReply.editDraft")}</Button>
                )}
              </section>
            )}
            {composing &&
              canReply &&
              result.canReply &&
              result.replySubject &&
              result.suggestion && (
                <CrmMailComposer
                  key={result.review.proof}
                  mailboxId={result.mailboxId}
                  target={{ type: "lead", id: leadId }}
                  recipient={result.sender}
                  replyActivityId={result.activityId}
                  replySubject={result.replySubject}
                  leadReplyPreview={result.review}
                  initialText={result.suggestion}
                  onRecorded={() => void client.invalidateQueries()}
                  onBusyChange={setBusy}
                  onRecoveryChange={setRecovery}
                />
              )}
          </>
        )}
        <p className="text-sm text-muted-foreground">{t("crm.leadReply.manual")}</p>
      </DialogContent>
    </Dialog>
  );
}
