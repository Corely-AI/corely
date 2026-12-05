import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type {
  InvoiceDto,
  VietnameseEInvoicePrepareReplacementInput,
  VietnameseEInvoiceReviewInput,
  VietnameseEInvoiceView,
} from "@corely/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from "@corely/ui";
import { formatDateTime } from "@corely/web-shared/shared/lib/formatters";
import { useInvoiceKeys, useInvoiceRuntime, useInvoicesApi } from "../invoice-runtime";
import { invoiceActionError } from "../utils/invoice-action-error";
import { downloadInvoiceFile } from "../utils/invoice-export";
import { VietnameseEInvoiceReviewDialog } from "./vietnamese-einvoice-review-dialog";
import { VietnameseEInvoiceReplacementDialog } from "./vietnamese-einvoice-replacement-dialog";

const providerPollIntervalMs = 3_000;
const providerPollWindowMs = 60_000;

export function VietnameseEInvoiceCard({ invoice }: { invoice: InvoiceDto }) {
  const { t } = useTranslation();
  const api = useInvoicesApi();
  const queryClient = useQueryClient();
  const invoiceKeys = useInvoiceKeys();
  const queryKey = useInvoiceKeys("vietnamese-einvoice").detail(invoice.id);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [replacementMode, setReplacementMode] = useState<"prepare" | "recover" | null>(null);
  const [pollUntil, setPollUntil] = useState(() => Date.now() + providerPollWindowMs);
  const submitKey = useRef<string | undefined>(undefined);
  const view = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.getVietnameseEInvoice(invoice.id, signal),
    retry: false,
    refetchInterval: ({ state }) => {
      const current = state.data?.record;
      const processing = current?.status === "SUBMITTED" || isArchivePending(current);
      return processing && Date.now() < pollUntil ? providerPollIntervalMs : false;
    },
  });
  const updateView = async (data: VietnameseEInvoiceView) => {
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, data);
  };
  const review = useMutation({
    mutationFn: (input: VietnameseEInvoiceReviewInput) =>
      api.reviewVietnameseEInvoice(invoice.id, input),
    onSuccess: async (data) => {
      await updateView(data);
      setReviewOpen(false);
      submitKey.current = undefined;
      submit.reset();
    },
    onError: () => {
      void view.refetch();
    },
  });
  const submit = useMutation({
    mutationFn: () =>
      api.submitVietnameseEInvoice(invoice.id, (submitKey.current ??= crypto.randomUUID())),
    onSuccess: async (data) => {
      await updateView(data);
      setPollUntil(Date.now() + providerPollWindowMs);
    },
    onError: () => {
      void view.refetch();
    },
  });
  const reconcile = useMutation({
    mutationFn: (retryUnseen: boolean) => api.reconcileVietnameseEInvoice(invoice.id, retryUnseen),
    onSuccess: async (data) => {
      await updateView(data);
      setPollUntil(Date.now() + providerPollWindowMs);
      submit.reset();
    },
  });
  const download = useMutation({
    mutationFn: () => api.downloadVietnameseEInvoiceXml(invoice.id),
    onSuccess: (xml) => {
      const suffix = (invoice.number ?? invoice.id).replace(/[^a-z0-9._-]+/gi, "-");
      downloadInvoiceFile(xml, `hoa-don-${suffix}.xml`);
    },
  });
  const prepareReplacement = useMutation({
    mutationFn: (input: VietnameseEInvoicePrepareReplacementInput) =>
      api.prepareVietnameseEInvoiceReplacement(invoice.id, input),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: invoiceKeys.all() }),
        queryClient.invalidateQueries({ queryKey }),
      ]);
      setReplacementMode(null);
    },
  });

  if (view.error && "status" in view.error && view.error.status === 404) {
    return null;
  }

  const data = view.data;
  const record = data?.record;
  const eligibility = data?.review;
  const displayStatus = record?.replacedByInvoiceId
    ? "REPLACED"
    : eligibility
      ? "NEEDS_REVIEW"
      : (record?.status ?? "NEEDS_REVIEW");
  const canSend = data?.canIssue && data.settings.enabled && data.settings.providerAvailable;
  const canReconcile =
    data?.canIssue &&
    data.settings.providerAvailable &&
    !eligibility &&
    (record?.status === "SUBMITTED" || isArchivePending(record));
  const canRetryUnseen =
    canSend &&
    !data.canResume &&
    !eligibility &&
    record?.status === "SUBMITTED" &&
    record.lastProviderCode === "AWAITING_PROVIDER";
  const pending =
    review.isPending || submit.isPending || reconcile.isPending || prepareReplacement.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("invoices.vietnameseEInvoice.title")}</CardTitle>
        <CardDescription>{t("invoices.vietnameseEInvoice.environment")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {view.isLoading && (
          <div role="status">
            <span className="sr-only">{t("invoices.vietnameseEInvoice.loading")}</span>
            <Skeleton className="h-5 w-32 motion-reduce:animate-none" />
          </div>
        )}
        {view.isError && !data && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm">
              {t("invoices.vietnameseEInvoice.loadFailed")}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={view.isFetching}
              onClick={() => void view.refetch()}
            >
              {t("common.retry")}
            </Button>
          </div>
        )}
        {data && (
          <>
            <div role="status">
              <Badge variant={record?.status === "REJECTED" ? "destructive" : "outline"}>
                {t(`invoices.vietnameseEInvoice.statuses.${displayStatus}`)}
              </Badge>
            </div>
            {!data.settings.enabled && (
              <p className="text-sm text-muted-foreground">
                {t("invoices.vietnameseEInvoice.disabled")}
              </p>
            )}
            {data.settings.enabled && !data.settings.providerAvailable && (
              <p className="text-sm text-muted-foreground">
                {t("invoices.vietnameseEInvoice.providerUnavailable")}
              </p>
            )}
            {eligibility && !eligibility.eligible && (
              <p role="status" className="text-sm text-muted-foreground">
                {eligibility.reason ?? t("invoices.vietnameseEInvoice.ineligible")}
              </p>
            )}
            {record && eligibility?.eligible && (
              <p className="text-sm text-muted-foreground">
                {t("invoices.vietnameseEInvoice.reviewAgain")}
              </p>
            )}
            {record && <VietnameseEInvoiceRecord record={record} />}
            {isArchivePending(record) && (
              <p className="text-sm text-muted-foreground">
                {t("invoices.vietnameseEInvoice.xmlPending")}
              </p>
            )}
            {submit.isError && !eligibility && (
              <p role="alert" className="text-sm text-destructive">
                {t("invoices.vietnameseEInvoice.submitFailed")}
              </p>
            )}
            {reconcile.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t("invoices.vietnameseEInvoice.reconcileFailed")}
              </p>
            )}
            {download.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t("invoices.vietnameseEInvoice.downloadFailed")}
              </p>
            )}
            <div className="flex flex-wrap gap-2 empty:hidden">
              {canSend && eligibility?.eligible && (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    review.reset();
                    setReviewOpen(true);
                  }}
                >
                  {t("invoices.vietnameseEInvoice.openReview")}
                </Button>
              )}
              {canSend && record?.status === "REVIEWED" && !eligibility && (
                <VietnameseEInvoiceConfirmation
                  action="submit"
                  disabled={pending}
                  onConfirm={() => submit.mutate()}
                />
              )}
              {canReconcile && (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => reconcile.mutate(false)}
                >
                  {t("invoices.vietnameseEInvoice.reconcile")}
                </Button>
              )}
              {canRetryUnseen && (
                <VietnameseEInvoiceConfirmation
                  action="retryUnseen"
                  disabled={pending}
                  onConfirm={() => reconcile.mutate(true)}
                />
              )}
              {canSend && data.canResume && (
                <Button variant="outline" disabled={pending} onClick={() => reconcile.mutate(true)}>
                  {t("invoices.vietnameseEInvoice.resumeSubmission")}
                </Button>
              )}
              {(data.canPrepareReplacement || data.canRecoverRejectedReplacement) && (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    prepareReplacement.reset();
                    setReplacementMode(data.canRecoverRejectedReplacement ? "recover" : "prepare");
                  }}
                >
                  {data.canRecoverRejectedReplacement
                    ? t("invoices.vietnameseEInvoice.recoverRejectedReplacement")
                    : t("invoices.vietnameseEInvoice.prepareReplacement")}
                </Button>
              )}
              {record?.xml && (
                <Button
                  variant="outline"
                  disabled={download.isPending}
                  onClick={() => download.mutate()}
                >
                  {t("invoices.vietnameseEInvoice.download")}
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
      {reviewOpen && canSend && eligibility?.eligible && (
        <VietnameseEInvoiceReviewDialog
          key={eligibility.fingerprint}
          invoice={invoice}
          review={eligibility}
          pending={review.isPending}
          error={
            review.error
              ? invoiceActionError(review.error, t("invoices.vietnameseEInvoice.reviewFailed"))
              : undefined
          }
          onClose={() => setReviewOpen(false)}
          onReview={(input) => review.mutate(input)}
        />
      )}
      {replacementMode && (
        <VietnameseEInvoiceReplacementDialog
          recoverRejected={replacementMode === "recover"}
          pending={prepareReplacement.isPending}
          error={
            prepareReplacement.error
              ? invoiceActionError(
                  prepareReplacement.error,
                  t("invoices.vietnameseEInvoice.prepareReplacementFailed")
                )
              : undefined
          }
          onDismiss={() => setReplacementMode(null)}
          onPrepare={(input) => prepareReplacement.mutate(input)}
        />
      )}
    </Card>
  );
}

function isArchivePending(record: VietnameseEInvoiceView["record"] | undefined) {
  return record?.status === "ACCEPTED" && (!record.xml || !record.authority?.number);
}

function VietnameseEInvoiceConfirmation({
  action,
  disabled,
  onConfirm,
}: {
  action: "submit" | "retryUnseen";
  disabled: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const label = t(`invoices.vietnameseEInvoice.${action}`);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant={action === "submit" ? "default" : "outline"} disabled={disabled}>
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`invoices.vietnameseEInvoice.${action}Title`)}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(`invoices.vietnameseEInvoice.${action}Confirmation`)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{label}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function VietnameseEInvoiceRecord({
  record,
}: {
  record: NonNullable<VietnameseEInvoiceView["record"]>;
}) {
  const { t } = useTranslation();
  const runtime = useInvoiceRuntime();
  const linkToInvoice = (id: string) => {
    const path = `/invoices/${encodeURIComponent(id)}`;
    return runtime?.route(path) ?? path;
  };
  const locale = t("common.locale");
  const authority = record.authority;
  const rows = [
    ["submissionRef", record.refId],
    ["series", authority?.series],
    ["authorityNumber", authority?.number],
    ["authorityCode", authority?.authorityCode],
    ["transactionId", authority?.transactionId],
    [
      "authorityIssueDate",
      authority &&
        new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(authority.issueDate)
        ),
    ],
    ["providerCode", record.status === "REJECTED" && record.lastProviderCode],
    ["lastChecked", record.lastCheckedAt && formatDateTime(record.lastCheckedAt, locale)],
    ["xmlSha256", record.xml?.sha256],
  ] as const;

  return (
    <>
      <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(
          ([key, value]) =>
            value && (
              <div key={key} className="min-w-0">
                <dt className="text-muted-foreground">{t(`invoices.vietnameseEInvoice.${key}`)}</dt>
                <dd className="break-all font-medium">{value}</dd>
              </div>
            )
        )}
      </dl>
      {(record.originalInvoiceId || record.replacedByInvoiceId) && (
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {record.originalInvoiceId && (
            <Link
              to={linkToInvoice(record.originalInvoiceId)}
              className="underline underline-offset-4"
            >
              {t("invoices.vietnameseEInvoice.viewOriginal")}
            </Link>
          )}
          {record.replacedByInvoiceId && (
            <Link
              to={linkToInvoice(record.replacedByInvoiceId)}
              className="underline underline-offset-4"
            >
              {t("invoices.vietnameseEInvoice.viewReplacement")}
            </Link>
          )}
        </div>
      )}
    </>
  );
}
