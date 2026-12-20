import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@corely/ui";
import type { CrmMailBatch, CrmMailBatchPreview } from "@corely/contracts";
import { crmMailBatchesApi } from "@corely/web-shared/lib/crm-mail-batches-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import { CrmAudienceSummaryView } from "./crm-audience-ui";
import { ImportError } from "./crm-import-ui";

/**
 * Draft review: render one message for the current audience, then approve and send with the
 * fingerprint from the reviewed preview. Approval stays unavailable until a preview succeeds.
 */
export function CrmMailBatchReview({ batch }: { batch: CrmMailBatch }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { key } = useCrmAudience();
  const sendKey = useRequestKey();
  const [preview, setPreview] = useState<CrmMailBatchPreview>();
  const [confirming, setConfirming] = useState(false);
  const [changed, setChanged] = useState<string>();
  const format = new Intl.NumberFormat(i18n.language);
  const render = useMutation({
    mutationFn: () => crmMailBatchesApi.preview(batch.id),
    onMutate: () => setChanged(undefined),
    onSuccess: (result) => {
      sendKey.reset();
      setPreview(result);
    },
  });
  const send = useMutation({
    mutationFn: (audienceFingerprint: string) =>
      crmMailBatchesApi.send(batch.id, {
        approved: true,
        audienceFingerprint,
        idempotencyKey: sendKey.get(audienceFingerprint),
      }),
    onSuccess: (sent) => {
      setConfirming(false);
      client.setQueryData(key("mail-batches", batch.id), sent);
      void client.invalidateQueries({ queryKey: key("mail-batches") });
    },
    onError: (error) => {
      if (normalizeError(error).status === 409) {
        // The audience changed since the preview: require a fresh preview before approval.
        setConfirming(false);
        setPreview(undefined);
        sendKey.reset();
        setChanged(normalizeError(error).detail || t("crm.mailBatches.audienceChanged"));
      }
    },
  });
  const audience = preview?.audience;
  const skipped = audience ? audience.total - audience.emailable : 0;
  return (
    <section className="space-y-4 rounded-lg border bg-card p-5" aria-labelledby="batch-review">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="batch-review" className="text-lg font-semibold">
            {t("crm.mailBatches.review")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("crm.mailBatches.reviewHelp")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={render.isPending || send.isPending}
            onClick={() => render.mutate()}
          >
            {t(
              render.isPending
                ? "common.loading"
                : preview
                  ? "crm.mailBatches.previewAgain"
                  : "crm.mailBatches.preview"
            )}
          </Button>
          <Button
            disabled={!audience || audience.emailable === 0 || send.isPending || render.isPending}
            onClick={() => setConfirming(true)}
          >
            {t("crm.mailBatches.approve")}
          </Button>
        </div>
      </div>
      {changed && (
        <div role="alert" className="rounded-lg border border-warning/40 bg-warning-muted p-4">
          <p className="break-words text-sm">{changed}</p>
        </div>
      )}
      {render.isError && <ImportError error={render.error} />}
      {send.isError && normalizeError(send.error).status !== 409 && (
        <ImportError error={send.error} />
      )}
      {!preview && !changed && (
        <p className="text-sm text-muted-foreground">{t("crm.mailBatches.previewFirst")}</p>
      )}
      {audience && <CrmAudienceSummaryView audience={audience} />}
      {preview &&
        (preview.sample ? (
          <article
            className="space-y-3 rounded-lg border p-4"
            aria-label={t("crm.mailBatches.sample")}
          >
            <dl className="grid gap-2 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
              <dt className="text-muted-foreground">{t("crm.mailBatches.sampleTo")}</dt>
              <dd className="break-all">{preview.sample.to}</dd>
              <dt className="text-muted-foreground">{t("common.subject")}</dt>
              <dd className="break-words font-medium">{preview.sample.subject}</dd>
            </dl>
            {preview.sample.text && (
              <pre className="whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-sans text-sm">
                {preview.sample.text}
              </pre>
            )}
            {preview.sample.html && (
              <iframe
                title={t("crm.mailBatches.htmlPreview")}
                sandbox=""
                srcDoc={preview.sample.html}
                className="h-80 w-full rounded-md border bg-white"
              />
            )}
          </article>
        ) : (
          <p role="status" className="text-sm">
            {t("crm.mailBatches.noSample")}
          </p>
        ))}
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!send.isPending) {
            setConfirming(open);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("crm.mailBatches.confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("crm.mailBatches.confirmBody", {
                emailable: format.format(audience?.emailable ?? 0),
                skipped: format.format(skipped),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {audience && skipped > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>{t("crm.mailBatches.skippedNoEmail", { count: audience.noEmail })}</li>
              <li>{t("crm.mailBatches.skippedNotPermitted", { count: audience.notPermitted })}</li>
              <li>{t("crm.mailBatches.skippedSuppressed", { count: audience.suppressed })}</li>
            </ul>
          )}
          {send.isError && normalizeError(send.error).status !== 409 && (
            <ImportError error={send.error} />
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={send.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <Button
              disabled={!audience || send.isPending}
              onClick={() => preview && send.mutate(preview.audienceFingerprint)}
            >
              {t(send.isPending ? "crm.mailBatches.sending" : "crm.mailBatches.approveSend", {
                count: audience?.emailable ?? 0,
              })}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
