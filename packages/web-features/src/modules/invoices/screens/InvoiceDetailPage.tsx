import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { invoiceActionError } from "../utils/invoice-action-error";
import { InvoiceDraftGuidanceSlot } from "@corely/invoices-ui";
import { invoiceCustomerOptions } from "../utils/invoice-customer-options";
import { copyInvoiceDraftInput, invoiceFormValues } from "../utils/invoice-form-values";
import {
  useInvoicesApi,
  useInvoiceKeys,
  useInvoiceNavigate,
  useInvoiceWorkspace,
  useInvoiceRuntime,
  useInvoiceDraftGuard,
} from "../invoice-runtime";
import { flushSync } from "react-dom";
import React, { useEffect, useMemo, useState, useCallback } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, FormProvider } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslation } from "react-i18next";
import { LoadingSkeleton, Button, Card, CardContent } from "@corely/ui";
import { toast } from "sonner";
import {
  invoiceFormSchema,
  toCreateInvoiceInput,
  getDefaultInvoiceFormValues,
  type InvoiceFormData,
} from "../schemas/invoice-form.schema";
import type { InvoiceEmailDraftLanguage, UpdateInvoiceInput } from "@corely/contracts";
import { InvoiceFooter } from "../components/InvoiceFooter";
import { SendInvoiceDialog } from "../components/SendInvoiceDialog";
import { InvoiceReceivables } from "../components/invoice-receivables";
import { InvoiceAccountingTrace } from "../components/invoice-accounting-trace";
import { InvoicePaymentDialog } from "../components/InvoicePaymentDialog";
import { InvoiceDetailHeader } from "../components/InvoiceDetailHeader";
import { InvoiceCopilotPanel } from "../components/InvoiceCopilotPanel";
import { VietnameseEInvoiceCard } from "../components/vietnamese-einvoice-card";
import { generateInvoiceNumber } from "../utils/invoice-generators";
import { useInvoiceSettlement } from "../hooks/use-invoice-settlement";
import { useSendInvoice } from "../hooks/use-send-invoice";
import { useInvoiceAccountantExport } from "../hooks/use-invoice-accountant-export";
import { useInvoicePdfDownload } from "../hooks/use-invoice-pdf-download";
import * as invoiceSource from "../components/invoice-time-controls";
import { downloadInvoiceExportCsv } from "../utils/invoice-export";
import { CustomerSelection } from "../components/invoice-form/CustomerSelection";
import { InvoiceMetadata } from "../components/invoice-form/InvoiceMetadata";
import { InvoiceLineItems } from "../components/invoice-form/InvoiceLineItems";
import { InvoiceTotals } from "../components/invoice-form/InvoiceTotals";
import { InvoiceNotes } from "../components/invoice-form/InvoiceNotes";

export default function InvoiceDetailPage() {
  const uiCopy = useUiCopy("ui.invoices-invoicedetailpage");
  const invoicesApi = useInvoicesApi();
  const invoiceQueryKeys = useInvoiceKeys();
  const { id } = useParams<{ id: string }>();
  const navigate = useInvoiceNavigate();
  const queryClient = useQueryClient();
  const { t, i18n } = useTranslation();
  const { activeWorkspace } = useInvoiceWorkspace();
  const runtime = useInvoiceRuntime();
  const locale = i18n.t("common.locale");

  const {
    data: invoiceData,
    isLoading,
    error,
  } = useQuery({
    queryKey: invoiceQueryKeys.detail(id ?? ""),
    queryFn: () => (id ? invoicesApi.getInvoice(id) : Promise.reject("Missing id")),
    enabled: Boolean(id),
    refetchInterval: ({ state }) =>
      state.data?.invoice.emailDeliveries?.some(
        (delivery) =>
          (delivery.status === "QUEUED" ||
            delivery.status === "SENT" ||
            delivery.status === "DELAYED" ||
            delivery.status === "FAILED") &&
          Date.now() - new Date(delivery.createdAt).getTime() < 5 * 60_000
      )
        ? 5_000
        : false,
  });

  const invoice = invoiceData?.invoice;
  const sourceInvoice = invoiceSource.hasInvoiceBillingSource(invoice) ? invoice : undefined;
  const originalInvoiceId = invoice?.sourceType === "invoice_correction" ? invoice.sourceId : null;
  const capabilities = invoiceData?.capabilities;
  const isViewOnly = invoice ? invoice.status !== "DRAFT" : false;
  const [isProcessing, setIsProcessing] = useState(false);
  const [correctionInvoiceId, setCorrectionInvoiceId] = useState<string>();

  const {
    isOpen: sendDialogOpen,
    setIsOpen: setSendDialogOpen,
    isSending,
    isReminder,
    currentInvoice,
    openSendDialog,
    handleSend: handleSendInvoice,
  } = useSendInvoice();

  const settlement = useInvoiceSettlement(invoice);

  const methods = useForm<InvoiceFormData>({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: getDefaultInvoiceFormValues(),
  });

  const { handleSubmit, reset, watch, setValue, getValues } = methods;
  useInvoiceDraftGuard("invoice-edit", methods.formState.isDirty);
  const hasUnsavedVietnameseDraft =
    invoice?.status === "DRAFT" &&
    (invoice.currency === "VND" || watch("currency") === "VND") &&
    methods.formState.isDirty;
  const language = i18n.resolvedLanguage ?? i18n.language;
  const defaultCopilotLanguage: InvoiceEmailDraftLanguage = language?.startsWith("de")
    ? "de"
    : language?.startsWith("vi")
      ? "vi"
      : "en";

  const additionalCustomerOptions = useMemo(
    () => invoiceCustomerOptions(invoice, t("customers.unknown")),
    [invoice, t]
  );

  useEffect(() => {
    if (!invoice) {
      return;
    }
    reset(invoiceFormValues(invoice));
  }, [invoice, reset]);

  const { downloadPdfWithWait, ensureInvoicePdfDefaults, logPdfDebug } = useInvoicePdfDownload({
    id,
    invoice,
    activeWorkspaceLegalEntityId: activeWorkspace?.legalEntityId,
    getPaymentMethodId: () => getValues("paymentMethodId") ?? undefined,
    setPaymentMethodId: (paymentMethodId) =>
      setValue("paymentMethodId", paymentMethodId, { shouldDirty: true }),
    queryClient,
    t,
    debugEnabled: import.meta.env.DEV,
  });

  const updateInvoice = useMutation({
    mutationFn: async (payload: Omit<UpdateInvoiceInput, "invoiceId">) => {
      if (!id || !invoice) {
        throw new Error("Missing invoice id");
      }
      return invoicesApi.updateInvoice(id, payload);
    },
    onError: (err) => {
      console.error("Update invoice failed", err);
      toast.error(t("invoices.errors.updateFailed"));
    },
  });

  const handleTransition = useCallback(
    async (to: string, input?: Record<string, string>) => {
      if (!id || !invoice) {
        return;
      }

      if (hasUnsavedVietnameseDraft && (to === "ISSUED" || to === "SENT")) {
        toast.info(t("invoices.vietnameseVat.saveBeforeIssuing"));
        return;
      }

      if (to === "SENT") {
        void openSendDialog(invoice);
        return;
      }
      if (to === "CANCELED" && invoice.accountingTrace) {
        setCorrectionInvoiceId(invoice.id);
        return;
      }

      setIsProcessing(true);
      try {
        if (to === "ISSUED") {
          await invoicesApi.finalizeInvoice(id);
          toast.success(t("invoices.issued"));
        } else if (to === "CANCELED") {
          await invoicesApi.cancelInvoice(id, input?.reason);
          toast.success(t("invoices.canceled"));
        }
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.detail(id ?? "") });
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
      } catch (err) {
        console.error("Transition failed", err);
        toast.error(invoiceActionError(err, t("invoices.status.updateFailed")));
      } finally {
        setIsProcessing(false);
      }
    },
    [hasUnsavedVietnameseDraft, id, invoice, queryClient, t]
  );
  const downloadAccountantExport = useInvoiceAccountantExport();
  const handleAction = useCallback(
    async (actionKey: string) => {
      if (!id || !invoice) {
        return;
      }

      if (
        hasUnsavedVietnameseDraft &&
        ["issue", "send", "download_pdf", "download-pdf", "downloadPdf"].includes(actionKey)
      ) {
        toast.info(t("invoices.vietnameseVat.saveBeforeIssuing"));
        return;
      }

      if (actionKey === "send" || actionKey === "resend") {
        void openSendDialog(invoice);
        return;
      }
      if (actionKey === "cancel" && invoice.accountingTrace) {
        setCorrectionInvoiceId(invoice.id);
        return;
      }
      logPdfDebug("Invoice header action clicked", { actionKey, invoiceId: id });

      setIsProcessing(true);
      try {
        switch (actionKey) {
          case "issue":
            await invoicesApi.finalizeInvoice(id);
            toast.success(t("invoices.issued"));
            break;
          case "download_pdf":
          case "download-pdf":
          case "downloadPdf":
            await ensureInvoicePdfDefaults();
            if (invoice?.status === "DRAFT") {
              await invoicesApi.finalizeInvoice(id);
              toast.success(t("invoices.issued"));
              await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.detail(id) });
              await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
            }
            await downloadPdfWithWait(id, { forceRegenerate: true });
            return;
          case "record_payment":
            settlement.openDialog();
            return;
          case "cancel":
            await invoicesApi.cancelInvoice(id);
            toast.success(t("invoices.notifications.canceled"));
            break;
          case "duplicate":
          case "create_correction": {
            const isCorrection = actionKey === "create_correction";
            const draft = await invoicesApi.createInvoice(
              copyInvoiceDraftInput(invoice, isCorrection)
            );
            toast.success(
              isCorrection
                ? t("invoices.notifications.correctionDraftCreated")
                : t("invoices.notifications.duplicated", { defaultValue: "Invoice duplicated" })
            );
            void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
            navigate(`/invoices/${draft.id}`);
            return;
          }
          case "export_accountant":
            await downloadAccountantExport(invoice);
            return;
          case "export":
            downloadInvoiceExportCsv(invoice, i18n.language);
            toast.success(t("common.success"));
            return;
          case "view_audit":
            navigate(`/audit?entity=invoice&id=${id}`);
            return;
          case "send_reminder":
            await openSendDialog(invoice, "reminder");
            return;
        }
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.detail(id ?? "") });
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
      } catch (err) {
        console.error("Action failed", err);
        toast.error(invoiceActionError(err, t("invoices.errors.actionFailed")));
      } finally {
        setIsProcessing(false);
      }
    },
    [
      downloadPdfWithWait,
      ensureInvoicePdfDefaults,
      hasUnsavedVietnameseDraft,
      downloadAccountantExport,
      i18n.language,
      id,
      invoice,
      settlement.openDialog,
      openSendDialog,
      navigate,
      queryClient,
      t,
    ]
  );

  const onFormSubmit = async (data: InvoiceFormData) => {
    if (!id || !invoice) {
      return;
    }
    if (invoice.currency === "VND" && invoice.status === "DRAFT" && isProcessing) {
      return;
    }
    if (isViewOnly) {
      toast.info(uiCopy("this-invoice-is-view"));
      return;
    }
    try {
      const createInput = toCreateInvoiceInput(data);
      const isDraft = invoice.status === "DRAFT";
      const headerPatch: UpdateInvoiceInput["headerPatch"] = {
        notes: createInput.notes,
        terms: createInput.terms,
      };
      if (isDraft) {
        headerPatch.customerPartyId = sourceInvoice ? undefined : createInput.customerPartyId;
        headerPatch.currency = sourceInvoice ? undefined : createInput.currency;
        if (createInput.currency === "VND" && !invoice.legalEntityId) {
          headerPatch.legalEntityId = activeWorkspace?.legalEntityId;
        }
        headerPatch.invoiceDate = createInput.invoiceDate;
        headerPatch.servicePeriod = createInput.servicePeriod;
        headerPatch.dueDate = createInput.dueDate;
        headerPatch.paymentMethodId = createInput.paymentMethodId;
      }

      const updateInput: Omit<UpdateInvoiceInput, "invoiceId"> = {
        headerPatch,
        ...(isDraft && !sourceInvoice ? { lineItems: createInput.lineItems } : {}),
      };
      await updateInvoice.mutateAsync(updateInput);
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.detail(id ?? "") });
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
      toast.success(t("invoices.updated"));
      flushSync(() => {
        reset(data);
        runtime?.registerDraft("invoice-edit", false);
      });
      navigate("/invoices");
    } catch {
      // errors handled by mutation
    }
  };

  if (isLoading) {
    return (
      <LoadingSkeleton
        variant="detail"
        label={t("invoices.loading")}
        className="p-6 lg:p-8"
        withHeading
      />
    );
  }

  if (error || !invoice) {
    return (
      <div className="p-6 lg:p-8 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => navigate("/invoices")}>
              <span className="text-lg">←</span>
            </Button>
            <h1 className="text-h2 text-foreground">{t("invoices.notFound")}</h1>
          </div>
          <Button variant="accent" onClick={() => navigate("/invoices")}>
            {t("invoices.backToList")}
          </Button>
        </div>
        <p className="text-muted-foreground">{t("invoices.notFoundDescription")}</p>
      </div>
    );
  }

  return (
    <FormProvider {...methods}>
      <div className={runtime ? "min-w-0 space-y-6" : "p-6 lg:p-8 space-y-6 animate-fade-in"}>
        <InvoiceDetailHeader
          invoice={invoice}
          capabilities={capabilities}
          isProcessing={isProcessing || settlement.dialogProps.isProcessing}
          onTransition={handleTransition}
          onAction={handleAction}
        />

        {!runtime && invoice.pdfStorageKey && (
          <Button
            variant="outline"
            onClick={() =>
              navigate(
                `/finance/documents?source=invoice&recordId=${encodeURIComponent(invoice.id)}`
              )
            }
          >
            {t("financeDocuments.title")}
          </Button>
        )}

        {originalInvoiceId && (
          <Button
            variant="link"
            className="px-0"
            onClick={() => navigate(`/invoices/${encodeURIComponent(originalInvoiceId)}`)}
          >
            {t("invoices.viewCorrectedInvoice")}
          </Button>
        )}
        <invoiceSource.InvoiceTimeSourceLink invoice={invoice} />

        {invoice.status === "DRAFT" && (
          <InvoiceDraftGuidanceSlot workspaceId={activeWorkspace?.id} />
        )}

        <SendInvoiceDialog
          open={sendDialogOpen}
          onOpenChange={setSendDialogOpen}
          invoice={currentInvoice || invoice}
          onSend={handleSendInvoice}
          isSending={isSending}
          isReminder={isReminder}
        />

        <InvoicePaymentDialog
          {...settlement.dialogProps}
          locale={locale}
          currency={invoice.currency}
        />
        <InvoiceReceivables invoice={invoice} locale={locale} />
        <InvoiceAccountingTrace
          invoice={invoice}
          locale={locale}
          onCloseCorrection={
            correctionInvoiceId === invoice.id ? () => setCorrectionInvoiceId(undefined) : undefined
          }
        />
        {invoice.currency === "VND" && invoice.status !== "DRAFT" && (
          <VietnameseEInvoiceCard key={invoice.id} invoice={invoice} />
        )}

        <InvoiceCopilotPanel
          invoiceId={invoice.id}
          invoiceStatus={invoice.status}
          amountDueCents={invoice.totals?.dueCents ?? 0}
          defaultLanguage={defaultCopilotLanguage}
        />

        <form onSubmit={handleSubmit(onFormSubmit)}>
          {isViewOnly && (
            <div className="mb-4 rounded-md border border-border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
              {uiCopy("this-invoice-is-finalized")}
            </div>
          )}
          {sourceInvoice && <invoiceSource.InvoiceSourceNotice invoice={sourceInvoice} />}
          <Card>
            <CardContent className="p-4 sm:p-8 space-y-8">
              <fieldset
                disabled={isViewOnly || (invoice.currency === "VND" && isProcessing)}
                className="min-w-0 space-y-8"
              >
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <fieldset disabled={Boolean(sourceInvoice)} className="min-w-0">
                    <CustomerSelection additionalOptions={additionalCustomerOptions} />
                  </fieldset>
                  <InvoiceMetadata
                    onGenerateInvoiceNumber={generateInvoiceNumber}
                    currencyReadOnly={isViewOnly || Boolean(sourceInvoice || originalInvoiceId)}
                  />
                </div>

                <InvoiceLineItems
                  locale={locale}
                  sourceInvoice={sourceInvoice}
                  readOnlyInvoice={isViewOnly ? invoice : undefined}
                />

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <InvoiceNotes />
                  <InvoiceTotals
                    locale={locale}
                    sourceInvoice={isViewOnly ? invoice : sourceInvoice}
                  />
                </div>

                <InvoiceFooter
                  legalEntityId={invoice.legalEntityId}
                  paymentMethodId={watch("paymentMethodId")}
                  onPaymentMethodSelect={(paymentMethodId) => {
                    if (isViewOnly) {
                      return;
                    }
                    setValue("paymentMethodId", paymentMethodId);
                  }}
                />
              </fieldset>
              {isViewOnly ? (
                <div className="flex justify-end pt-6 border-t border-border text-sm text-muted-foreground">
                  {uiCopy("view-only")}
                </div>
              ) : (
                <div className="flex justify-end pt-6 border-t border-border">
                  <Button
                    type="submit"
                    variant="accent"
                    disabled={updateInvoice.isPending || isProcessing}
                  >
                    {updateInvoice.isPending ? t("common.saving") : t("common.saveChanges")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </form>
      </div>
    </FormProvider>
  );
}
