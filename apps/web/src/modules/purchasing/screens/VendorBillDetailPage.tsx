import {
  SpendSafetyPanel,
  useSpendSafety,
} from "@corely/web-shared/shared/components/spend-safety-panel";
import { normalizeError } from "@corely/api-client";
import { VendorBillComparisonDraftSchema } from "@corely/contracts";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Save,
  Check,
  Upload,
  CreditCard,
  XCircle,
  ExternalLink,
  Undo2,
  Printer,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { Badge } from "@corely/ui";
import { Input } from "@corely/ui";
import { Textarea } from "@corely/ui";
import { Label } from "@corely/ui";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { purchasingApi } from "@/lib/purchasing-api";
import { VietnameseVatReviewCard } from "../components/vietnamese-vat-review-card";
import { VendorBillSettlement } from "../components/vendor-bill-settlement";
import { VendorBillLines, type VendorBillDraftLine } from "../components/vendor-bill-lines";
import { VendorBillMoneyBasisStatus } from "../components/vendor-bill-money-basis-status";
import { VendorBillPrint } from "../components/vendor-bill-print";
import {
  RecurringInvoiceExceptions,
  SubmittedSupplierInvoice,
} from "../components/submitted-supplier-invoice";
import { SupplierTopUpCard } from "../components/supplier-top-up-card";
import { VendorBillReviewCard } from "../components/vendor-bill-review-card";
import { VendorBillSuggestionsCard } from "../components/vendor-bill-suggestions-card";
import {
  VendorBillCorrectionStatus,
  type VendorBillCorrection,
} from "../components/vendor-bill-correction-dialog";
import {
  canRecordVendorBillPayment,
  formatVendorBillMoney,
  parseVendorBillLineAmounts,
  validVendorBillLineAmounts,
} from "../vendor-bill-money";

const amountRows = ["subtotal", "tax", "paid", "due"] as const;

export default function VendorBillDetailPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const permissions = useEffectivePermissions().data?.permissions;
  const canWrite = hasPermission(permissions, "purchasing.write");
  const billQueryKey = ["vendorBills", activeWorkspaceId, id];
  const [supplierSearch, setSupplierSearch] = useState("");
  const [header, setHeader] = useState({
    supplierPartyId: "",
    billNumber: "",
    billDate: "",
    dueDate: "",
    currency: "",
  });
  const [dirty, setDirty] = useState(false);
  const [correction, setCorrection] = useState<{
    billId: string;
    selection: VendorBillCorrection;
  } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: billQueryKey,
    queryFn: () => purchasingApi.getVendorBill(id || ""),
    enabled: Boolean(id && activeWorkspaceId),
  });
  const reviewQueryKey = ["vendor-bill-review", activeWorkspaceId, id, data?.updatedAt];
  const review = useQuery({
    queryKey: reviewQueryKey,
    queryFn: () => purchasingApi.getVendorBillReview(id ?? "", activeWorkspaceId ?? ""),
    enabled: Boolean(id && activeWorkspaceId && data),
    retry: false,
    meta: { persist: false },
  });
  const spendSafety = useSpendSafety(
    data && id ? `/purchasing/vendor-bills/${encodeURIComponent(id)}` : null,
    activeWorkspaceId,
    data?.updatedAt
  );
  const held = spendSafety.query.data?.status === "HELD";
  const routed = Boolean(
    review.data?.routePolicyId || review.data?.history.at(-1)?.action === "SUBMIT"
  );

  const [notes, setNotes] = useState("");
  const [lineItems, setLineItems] = useState<VendorBillDraftLine[]>([]);
  const { data: suppliers } = useQuery({
    queryKey: ["bill-draft-suppliers", activeWorkspaceId, supplierSearch],
    queryFn: () => purchasingApi.listSuppliers({ search: supplierSearch || undefined }),
    enabled: Boolean(data?.sourceFilename && !data.supplierLocked && data.status === "DRAFT"),
  });
  const currencyCode = header.currency.trim().toUpperCase();
  const importedHeader = {
    supplierPartyId: header.supplierPartyId || null,
    billNumber: header.billNumber.trim() || null,
    currency: currencyCode || null,
  };
  const checkImportedBasis = Boolean(
    data?.sourceFilename &&
    data.status === "DRAFT" &&
    !data.currency &&
    (data.lineItems.length === 0 || data.pendingWholeDongBasis) &&
    (currencyCode === "VND" || !currencyCode)
  );
  const moneyBasis = useQuery({
    queryKey: ["vendor-bill-money-basis", activeWorkspaceId],
    queryFn: () => purchasingApi.getVendorBillMoneyBasis(),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: Boolean(activeWorkspaceId && checkImportedBasis && canWrite),
  });
  const waitingForBasis =
    checkImportedBasis && (!moneyBasis.data || moneyBasis.isFetching || moneyBasis.isError);
  const wholeDong =
    (data?.currency === "VND" && data.amountScale === 0) ||
    (checkImportedBasis &&
      (data?.pendingWholeDongBasis || moneyBasis.data?.wholeDongForVnd === true));
  const parsedLines = lineItems.map(({ unitCost, quantity, ...line }) => ({
    ...line,
    ...parseVendorBillLineAmounts({ unitCost, quantity }, wholeDong),
  }));
  const validLines = validVendorBillLineAmounts(parsedLines, wholeDong);

  useEffect(() => {
    if (data) {
      setNotes(data.notes ?? "");
      setHeader({
        supplierPartyId: data.supplierPartyId ?? "",
        billNumber: data.billNumber ?? "",
        billDate: data.billDate ?? "",
        dueDate: data.dueDate ?? "",
        currency: data.currency ?? "",
      });
      setLineItems(
        data.lineItems.map(({ unitCostCents, quantity, ...line }) => ({
          ...line,
          quantity: String(quantity),
          unitCost: String(unitCostCents),
        }))
      );
      setDirty(false);
    }
  }, [data]);

  const updateHeader = (key: keyof typeof header, value: string) => {
    setDirty(true);
    setHeader((current) => ({ ...current, [key]: value }));
  };

  const updateMutation = useMutation({
    mutationFn: () =>
      purchasingApi.updateVendorBill(id || "", {
        headerPatch: data?.sourceFilename
          ? {
              notes,
              ...importedHeader,
              billDate: header.billDate || null,
              dueDate: header.dueDate || null,
            }
          : { notes },
        expectedAmountScale: wholeDong && (currencyCode || parsedLines.length > 0) ? 0 : null,
        lineItems: parsedLines,
      }),
    onSuccess: (bill) => {
      queryClient.setQueryData(billQueryKey, {
        ...bill,
        supplierName:
          bill.supplierName ??
          (bill.supplierPartyId === data?.supplierPartyId ? data?.supplierName : undefined),
        supplierInvoiceDetails:
          bill.supplierPartyId === data?.supplierPartyId ? data?.supplierInvoiceDetails : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] });
    },
  });

  const original = useMutation({
    mutationFn: () => purchasingApi.getVendorBillOriginal(id || ""),
  });

  const openOriginal = () => {
    const tab = window.open("about:blank", "_blank");
    if (tab) {
      tab.opener = null;
    }
    original.mutate(undefined, {
      onSuccess: ({ url }) => {
        if (tab) {
          tab.location.replace(url);
        } else {
          window.location.assign(url);
        }
      },
      onError: () => tab?.close(),
    });
  };

  const approve = useMutation({
    mutationFn: () => purchasingApi.approveVendorBill(id || ""),
    onSettled: () => void spendSafety.query.refetch(),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] }),
  });
  const post = useMutation({
    mutationFn: () => purchasingApi.postVendorBill(id || ""),
    onSuccess: (bill) => {
      queryClient.setQueryData(billQueryKey, {
        ...bill,
        supplierName:
          bill.supplierName ??
          (bill.supplierPartyId === data?.supplierPartyId ? data?.supplierName : undefined),
        supplierInvoiceDetails:
          bill.supplierPartyId === data?.supplierPartyId ? data?.supplierInvoiceDetails : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] });
    },
  });
  const voidBill = useMutation({
    mutationFn: () => purchasingApi.voidVendorBill(id || ""),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] }),
  });

  if (isLoading) {
    return <PageLoadingSkeleton variant="detail" />;
  }

  if (!data) {
    return (
      <p className="p-6" role="alert">
        {t("purchasing.invoiceEmail.billFailed")}
      </p>
    );
  }

  const editable = data.status === "DRAFT" && canWrite;
  const importedDraft = Boolean(data.sourceFilename && editable);
  const pending =
    updateMutation.isPending || approve.isPending || post.isPending || voidBill.isPending;
  const actionError =
    updateMutation.error ?? approve.error ?? post.error ?? voidBill.error ?? original.error;
  const savedBillComplete =
    data.lineItems.every((line) => line.description.trim()) &&
    Boolean(
      data.supplierPartyId &&
      data.billDate &&
      data.dueDate &&
      data.currency &&
      data.totals.totalCents > 0
    );
  const supplierOptions = suppliers?.suppliers ?? [];
  const comparisonDraft =
    importedDraft && dirty
      ? VendorBillComparisonDraftSchema.safeParse({
          ...importedHeader,
          amountScale: wholeDong ? 0 : null,
          lineItems: parsedLines,
        })
      : undefined;
  const correctable = canWrite && data.correctionByReversal === true;
  const canCorrectPayment = canWrite && (correctable || data.allowsExternalSettlement);
  const hasActivePayments = (data.payments ?? []).some((payment) => !payment.reversedAt);

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in">
      <VendorBillPrint bill={data} workspace={activeWorkspace} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("purchasing.vendorBills.title")}
            onClick={() => navigate("/purchasing/vendor-bills")}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-h1 text-foreground">{t("purchasing.vendorBills.detailTitle")}</h1>
            <div className="flex flex-wrap items-center gap-2 break-all text-sm text-muted-foreground">
              <span>
                {data.billNumber || data.sourceFilename || t("purchasing.statuses.draft")}
              </span>
              <Badge>{t(`purchasing.statuses.${data.status.toLowerCase()}`)}</Badge>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(data.sourceFilename || Boolean(data.payments?.length)) && (
            <Button asChild variant="outline">
              <Link
                to={`/finance/documents?source=supplier&recordId=${encodeURIComponent(data.id)}`}
              >
                {t("financeDocuments.title")}
              </Link>
            </Button>
          )}
          <Button variant="outline" type="button" onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            {t("purchasing.vendorBills.exportPdf")}
          </Button>
          {editable && (
            <Button
              variant="accent"
              disabled={pending || !validLines || waitingForBasis}
              onClick={() => updateMutation.mutate()}
            >
              <Save className="h-4 w-4" />
              {t("purchasing.actions.saveDraft")}
            </Button>
          )}
          {editable && !routed && (
            <Button
              variant="outline"
              disabled={pending || held || (importedDraft && (dirty || !savedBillComplete))}
              onClick={() => approve.mutate()}
            >
              <Check className="h-4 w-4" />
              {t("purchasing.actions.approve")}
            </Button>
          )}
          {canWrite && data.status === "APPROVED" && (
            <Button variant="outline" disabled={pending} onClick={() => post.mutate()}>
              <Upload className="h-4 w-4" />
              {t("purchasing.actions.post")}
            </Button>
          )}
          {canWrite && canRecordVendorBillPayment(data) && (
            <Button
              variant="outline"
              onClick={() => navigate(`/purchasing/vendor-bills/${data.id}/pay`)}
            >
              <CreditCard className="h-4 w-4" />
              {t(
                data.allowsExternalSettlement
                  ? "purchasing.billReview.confirmPayment"
                  : "purchasing.actions.recordPayment"
              )}
            </Button>
          )}
          {correctable && data.status === "POSTED" && !hasActivePayments && (
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => setCorrection({ billId: data.id, selection: { kind: "bill" } })}
            >
              <Undo2 className="h-4 w-4" />
              {t("purchasing.vendorBills.correction.correctBill")}
            </Button>
          )}
          {canWrite && (data.status === "DRAFT" || data.status === "APPROVED") && (
            <Button variant="ghost" disabled={pending} onClick={() => voidBill.mutate()}>
              <XCircle className="h-4 w-4" />
              {t("purchasing.actions.void")}
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <p className="text-sm text-destructive" role="alert">
          {normalizeError(actionError).detail}
        </p>
      )}
      {editable && !validLines && (
        <p className="text-sm text-destructive" role="alert">
          {t(
            wholeDong
              ? "purchasing.vendorBills.invalidWholeDongLines"
              : "purchasing.vendorBills.invalidLineAmounts"
          )}
        </p>
      )}
      {editable && waitingForBasis && (
        <VendorBillMoneyBasisStatus
          failed={moneyBasis.isError && !moneyBasis.isFetching}
          onRetry={() => void moneyBasis.refetch()}
        />
      )}
      <VendorBillCorrectionStatus
        bill={data}
        paymentsFirst={correctable && hasActivePayments}
        correction={
          correction &&
          correction.billId === id &&
          (correction.selection.kind === "bill" ? correctable : canCorrectPayment)
            ? correction.selection
            : null
        }
        onClose={(corrected) => {
          setCorrection((current) => (current?.billId === data.id ? null : current));
          if (corrected) {
            void queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] });
          }
        }}
      />
      {importedDraft && (dirty || !savedBillComplete) && (
        <p className="text-sm text-muted-foreground">{t("purchasing.invoiceEmail.reviewHint")}</p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="order-2 lg:order-none lg:col-span-2">
          <CardContent className="p-6 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="bill-supplier">{t("purchasing.fields.supplier")}</Label>
                {importedDraft && !data.supplierLocked ? (
                  <>
                    <Input
                      aria-label={t("purchasing.invoiceEmail.searchSuppliers")}
                      placeholder={t("purchasing.invoiceEmail.searchSuppliers")}
                      value={supplierSearch}
                      onChange={(event) => setSupplierSearch(event.target.value)}
                    />
                    <select
                      id="bill-supplier"
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      value={header.supplierPartyId}
                      onChange={(event) => updateHeader("supplierPartyId", event.target.value)}
                    >
                      <option value="">{t("purchasing.invoiceEmail.chooseSupplier")}</option>
                      {header.supplierPartyId &&
                        !supplierOptions.some(
                          (supplier) => supplier.id === header.supplierPartyId
                        ) && (
                          <option value={header.supplierPartyId}>{header.supplierPartyId}</option>
                        )}
                      {supplierOptions.map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.displayName}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <Input
                    id="bill-supplier"
                    value={data.supplierName ?? header.supplierPartyId}
                    disabled
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="bill-number">{t("purchasing.fields.billNumber")}</Label>
                <Input
                  id="bill-number"
                  value={header.billNumber}
                  disabled={!importedDraft}
                  onChange={(event) => updateHeader("billNumber", event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bill-date">{t("purchasing.fields.billDate")}</Label>
                <Input
                  id="bill-date"
                  type="date"
                  value={header.billDate}
                  disabled={!importedDraft}
                  onChange={(event) => updateHeader("billDate", event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bill-due-date">{t("purchasing.fields.dueDate")}</Label>
                <Input
                  id="bill-due-date"
                  type="date"
                  value={header.dueDate}
                  disabled={!importedDraft}
                  onChange={(event) => updateHeader("dueDate", event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bill-currency">{t("purchasing.fields.currency")}</Label>
                <Input
                  id="bill-currency"
                  value={header.currency}
                  disabled={!importedDraft || data.amountScale === 0}
                  maxLength={3}
                  onChange={(event) => updateHeader("currency", event.target.value)}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="bill-notes">{t("common.notes")}</Label>
              <Textarea
                id="bill-notes"
                value={notes}
                onChange={(event) => {
                  setNotes(event.target.value);
                  setDirty(true);
                }}
                disabled={!editable}
              />
            </div>

            <VendorBillLines
              lines={lineItems}
              editable={editable && !waitingForBasis}
              importedDraft={importedDraft}
              wholeDong={wholeDong}
              onChange={(lines) => {
                setLineItems(lines);
                setDirty(true);
              }}
            />
          </CardContent>
        </Card>

        <div className="contents lg:flex lg:flex-col lg:gap-4">
          {data.currency === "VND" && activeWorkspaceId && (
            <VietnameseVatReviewCard
              key={`${activeWorkspaceId}:${data.id}:${data.updatedAt}`}
              workspaceId={activeWorkspaceId}
              bill={data}
            />
          )}
          <RecurringInvoiceExceptions exceptions={data.scheduleExceptions} />
          {data.supplierInvoiceDetails && (
            <Card>
              <CardContent className="pt-6">
                <SubmittedSupplierInvoice
                  invoice={data.supplierInvoiceDetails}
                  billTotal={data.totals.totalCents}
                  billCurrency={data.currency}
                  billAmountScale={data.amountScale}
                />
              </CardContent>
            </Card>
          )}
          {data.sourceFilename && (
            <Card className="order-1 lg:order-none">
              <CardContent className="space-y-3 p-6">
                <h2 className="text-lg font-semibold">{t("purchasing.invoiceEmail.original")}</h2>
                <p className="break-all text-sm text-muted-foreground">{data.sourceFilename}</p>
                <Button variant="outline" disabled={original.isPending} onClick={openOriginal}>
                  <ExternalLink className="h-4 w-4" />
                  {t("purchasing.invoiceEmail.openOriginal")}
                </Button>
              </CardContent>
            </Card>
          )}
          {activeWorkspaceId && data.status === "DRAFT" && (
            <VendorBillSuggestionsCard
              key={`${activeWorkspaceId}:${data.id}:${data.updatedAt}`}
              bill={data}
              workspaceId={activeWorkspaceId}
              draft={
                comparisonDraft
                  ? !waitingForBasis && comparisonDraft.success
                    ? comparisonDraft.data
                    : null
                  : undefined
              }
              onUse={editable && !pending ? updateHeader : undefined}
            />
          )}
          <Card className="order-3 lg:order-none">
            <CardContent className="p-6 space-y-3">
              <h2 className="text-lg font-semibold">
                {t("purchasing.vendorBills.amounts.totals")}
              </h2>
              {amountRows.map((label) => (
                <div
                  key={label}
                  className={`flex justify-between gap-2 ${label === "due" ? "font-semibold" : "text-sm"}`}
                >
                  <span>{t(`purchasing.vendorBills.amounts.${label}`)}</span>
                  <span>
                    {formatVendorBillMoney(
                      data.totals[`${label}Cents`],
                      data.currency,
                      i18n.t("common.locale"),
                      data.amountScale
                    )}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
          <SpendSafetyPanel {...spendSafety} />
          {activeWorkspaceId && review.data?.billRevision === data.updatedAt && (
            <VendorBillReviewCard
              key={`${activeWorkspaceId}:${data.id}:${data.updatedAt}`}
              id={data.id}
              workspaceId={activeWorkspaceId}
              dirty={dirty || pending}
              review={review.data}
              held={held}
              afterChange={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["vendorBills", activeWorkspaceId],
                });
                void queryClient.invalidateQueries({ queryKey: reviewQueryKey });
                void spendSafety.query.refetch();
              }}
            />
          )}
          {activeWorkspaceId && data.workspaceId === activeWorkspaceId && (
            <SupplierTopUpCard
              key={`${activeWorkspaceId}:${data.id}`}
              bill={data}
              workspaceId={activeWorkspaceId}
              canWrite={canWrite}
              dirty={dirty || pending}
              onChange={() => {
                void queryClient.invalidateQueries({ queryKey: billQueryKey });
                void queryClient.invalidateQueries({ queryKey: reviewQueryKey });
              }}
            />
          )}
          <VendorBillSettlement
            bill={data}
            canReadJournal={hasPermission(permissions, "accounting.ledger.read")}
            onReversePayment={
              canCorrectPayment && !pending
                ? (paymentId) =>
                    setCorrection({ billId: data.id, selection: { kind: "payment", paymentId } })
                : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}
