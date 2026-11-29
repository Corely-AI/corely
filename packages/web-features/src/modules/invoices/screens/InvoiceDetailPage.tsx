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
import { InvoicePaymentDialog } from "../components/InvoicePaymentDialog";
import { InvoiceDetailHeader } from "../components/InvoiceDetailHeader";
import { InvoiceCopilotPanel } from "../components/InvoiceCopilotPanel";
import { generateInvoiceNumber } from "../utils/invoice-generators";
import { useSendInvoice } from "../hooks/use-send-invoice";
import { useInvoiceAccountantExport } from "../hooks/use-invoice-accountant-export";
import { useInvoicePdfDownload } from "../hooks/use-invoice-pdf-download";
import { InvoiceTimeDraftNotice, InvoiceTimeSourceLink } from "../components/invoice-time-controls";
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
  });

  const invoice = invoiceData?.invoice;
  const timeInvoice = invoice?.sourceType === "time_billing" ? invoice : undefined;
  const originalInvoiceId = invoice?.sourceType === "invoice_correction" ? invoice.sourceId : null;
  const capabilities = invoiceData?.capabilities;
  const isViewOnly = invoice ? invoice.status !== "DRAFT" : false;
  const outstandingGrossDueCents = useMemo(() => {
    if (!invoice) {
      return 0;
    }

    const dueCents = Math.max(0, invoice.totals?.dueCents ?? 0);
    const totalMinusPaidCents = Math.max(
      0,
      (invoice.totals?.totalCents ?? 0) - (invoice.totals?.paidCents ?? 0)
    );

    // Prefer the gross outstanding amount if backend dueCents is lower.
    return Math.max(dueCents, totalMinusPaidCents);
  }, [invoice]);

  const [isProcessing, setIsProcessing] = useState(false);

  const {
    isOpen: sendDialogOpen,
    setIsOpen: setSendDialogOpen,
    isSending,
    currentInvoice,
    openSendDialog,
    handleSend: handleSendInvoice,
  } = useSendInvoice();

  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<string>("");
  const [paymentDate, setPaymentDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [paymentNote, setPaymentNote] = useState<string>("");

  const methods = useForm<InvoiceFormData>({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: getDefaultInvoiceFormValues(),
  });

  const { handleSubmit, reset, watch, setValue, getValues } = methods;
  useInvoiceDraftGuard("invoice-edit", methods.formState.isDirty);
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
    setPaymentAmount(
      outstandingGrossDueCents > 0 ? (outstandingGrossDueCents / 100).toFixed(2) : ""
    );
  }, [invoice, outstandingGrossDueCents, reset]);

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

      if (to === "SENT") {
        void openSendDialog(invoice);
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
    [id, invoice, queryClient]
  );
  const downloadAccountantExport = useInvoiceAccountantExport();
  const handleAction = useCallback(
    async (actionKey: string) => {
      if (!id || !invoice) {
        return;
      }

      if (actionKey === "send" || actionKey === "resend") {
        void openSendDialog(invoice);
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
            setPaymentDialogOpen(true);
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
            toast.info(t("invoices.notifications.reminderSoon"));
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
      downloadAccountantExport,
      i18n.language,
      id,
      invoice,
      invoice?.status,
      navigate,
      queryClient,
      t,
    ]
  );

  const onFormSubmit = async (data: InvoiceFormData) => {
    if (!id || !invoice) {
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
        headerPatch.customerPartyId = timeInvoice ? undefined : createInput.customerPartyId;
        headerPatch.currency = timeInvoice ? undefined : createInput.currency;
        headerPatch.invoiceDate = createInput.invoiceDate;
        headerPatch.dueDate = createInput.dueDate;
        headerPatch.paymentMethodId = createInput.paymentMethodId;
      }

      const updateInput: Omit<UpdateInvoiceInput, "invoiceId"> = {
        headerPatch,
        ...(isDraft && !timeInvoice ? { lineItems: createInput.lineItems } : {}),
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

  const recordPayment = () => {
    if (!id) {
      return;
    }
    const amountCents = Math.round(parseFloat(paymentAmount || "0") * 100);
    if (!amountCents || Number.isNaN(amountCents)) {
      toast.error(t("invoices.errors.invalidAmount"));
      return;
    }
    setIsProcessing(true);
    invoicesApi
      .recordPayment({
        invoiceId: id,
        amountCents,
        paidAt: paymentDate ? new Date(paymentDate).toISOString() : undefined,
        note: paymentNote || undefined,
      })
      .then(() => {
        setPaymentDialogOpen(false);
        setPaymentNote("");
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.detail(id ?? "") });
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
        toast.success(t("common.success"));
      })
      .catch((err) => {
        console.error("Record payment failed", err);
        toast.error(t("invoices.payments.recordFailed"));
      })
      .finally(() => {
        setIsProcessing(false);
      });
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
          isProcessing={isProcessing}
          onTransition={handleTransition}
          onAction={handleAction}
        />

        {originalInvoiceId && (
          <Button
            variant="link"
            className="px-0"
            onClick={() => navigate(`/invoices/${encodeURIComponent(originalInvoiceId)}`)}
          >
            {t("invoices.viewCorrectedInvoice")}
          </Button>
        )}
        <InvoiceTimeSourceLink invoice={invoice} />

        {invoice.status === "DRAFT" && (
          <InvoiceDraftGuidanceSlot workspaceId={activeWorkspace?.id} />
        )}

        <SendInvoiceDialog
          open={sendDialogOpen}
          onOpenChange={setSendDialogOpen}
          invoice={currentInvoice || invoice}
          onSend={handleSendInvoice}
          isSending={isSending}
        />

        <InvoicePaymentDialog
          open={paymentDialogOpen}
          onOpenChange={setPaymentDialogOpen}
          paymentAmount={paymentAmount}
          paymentDate={paymentDate}
          paymentNote={paymentNote}
          onPaymentAmountChange={setPaymentAmount}
          onPaymentDateChange={setPaymentDate}
          onPaymentNoteChange={setPaymentNote}
          onSave={recordPayment}
          isProcessing={isProcessing}
          dueCents={outstandingGrossDueCents}
          locale={i18n.t("common.locale")}
          currency={invoice.currency}
        />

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
          {timeInvoice && !isViewOnly && <InvoiceTimeDraftNotice />}
          <Card>
            <CardContent className="p-4 sm:p-8 space-y-8">
              <fieldset disabled={isViewOnly} className="min-w-0 space-y-8">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <fieldset disabled={Boolean(timeInvoice)} className="min-w-0">
                    <CustomerSelection additionalOptions={additionalCustomerOptions} />
                  </fieldset>
                  <InvoiceMetadata onGenerateInvoiceNumber={generateInvoiceNumber} />
                </div>

                <InvoiceLineItems locale={locale} timeInvoice={timeInvoice} />

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <InvoiceNotes />
                  <InvoiceTotals locale={locale} timeInvoice={timeInvoice} />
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
