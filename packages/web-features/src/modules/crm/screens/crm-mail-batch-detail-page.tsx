import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  LoadingSkeleton,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmMailBatchesApi } from "@corely/web-shared/lib/crm-mail-batches-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import {
  activeBatchStatuses,
  cancelableBatchStatuses,
  CrmAudienceGuard,
  CrmMailBatchStatusBadge,
  useFormatDate,
} from "../components/crm-audience-ui";
import { CrmMailBatchReview } from "../components/crm-mail-batch-review";
import { CrmMailBatchReport } from "../components/crm-mail-batch-report";
import { ImportError } from "../components/crm-import-ui";

export default function CrmMailBatchDetailPage() {
  return (
    <CrmAudienceGuard allow={(audience) => audience.canBatch} denied="crm.mailBatches.denied">
      <BatchDetail />
    </CrmAudienceGuard>
  );
}

function BatchDetail() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const formatDate = useFormatDate();
  const client = useQueryClient();
  const { key } = useCrmAudience();
  const cancelKey = useRequestKey();
  const [canceling, setCanceling] = useState(false);
  const query = useQuery({
    queryKey: key("mail-batches", id),
    queryFn: () => crmMailBatchesApi.get(id),
    meta: { persist: false },
    // Refresh the report while the batch is being sent.
    refetchInterval: (state) =>
      state.state.data && activeBatchStatuses.has(state.state.data.status) ? 5000 : false,
  });
  const cancel = useMutation({
    mutationFn: () => crmMailBatchesApi.cancel(id, cancelKey.get("cancel")),
    onSuccess: (batch) => {
      cancelKey.reset();
      setCanceling(false);
      client.setQueryData(key("mail-batches", id), batch);
      void client.invalidateQueries({ queryKey: key("mail-batches") });
    },
  });
  const back = { to: "/crm/mail-batches", label: t("crm.mailBatches.title") };
  if (query.isPending) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" withHeading label={t("common.loading")} />
      </PageLayout>
    );
  }
  if (query.isError) {
    return (
      <PageLayout>
        <PageHeader title={t("crm.mailBatches.title")} back={back} />
        {normalizeError(query.error).status === 404 ? (
          <p role="alert">{t("crm.mailBatches.notFound")}</p>
        ) : (
          <ImportError error={query.error} retry={() => void query.refetch()} />
        )}
      </PageLayout>
    );
  }
  const batch = query.data;
  return (
    <PageLayout>
      <PageHeader
        title={batch.subject}
        back={back}
        actions={
          cancelableBatchStatuses.has(batch.status) && (
            <Button
              variant="outline"
              disabled={cancel.isPending}
              onClick={() => setCanceling(true)}
            >
              {t("crm.mailBatches.cancel")}
            </Button>
          )
        }
      />
      <dl className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-sm text-muted-foreground">{t("common.status")}</dt>
          <dd>
            <CrmMailBatchStatusBadge status={batch.status} />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">{t("crm.mailBatches.segment")}</dt>
          <dd className="break-words">
            <Link className="underline" to={"/crm/segments/" + encodeURIComponent(batch.segmentId)}>
              {batch.segmentName ?? t("crm.mailBatches.segmentRemoved")}
            </Link>
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t("crm.mailBatches.rate")}</dt>
          <dd>{batch.ratePerMinute}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">
            {t(batch.approvedAt ? "crm.mailBatches.approvedAt" : "common.created")}
          </dt>
          <dd>{formatDate(batch.approvedAt ?? batch.createdAt)}</dd>
        </div>
      </dl>
      {batch.status === "DRAFT" && <CrmMailBatchReview batch={batch} />}
      {batch.status !== "DRAFT" && <CrmMailBatchReport counts={batch.counts} />}
      {activeBatchStatuses.has(batch.status) && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("crm.mailBatches.autoRefresh")}
        </p>
      )}
      <AlertDialog
        open={canceling}
        onOpenChange={(open) => {
          if (!cancel.isPending) {
            setCanceling(open);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("crm.mailBatches.cancelTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("crm.mailBatches.cancelHelp")}</AlertDialogDescription>
          </AlertDialogHeader>
          {cancel.isError && <ImportError error={cancel.error} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancel.isPending}>{t("common.back")}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              {t(cancel.isPending ? "common.saving" : "crm.mailBatches.cancel")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageLayout>
  );
}
