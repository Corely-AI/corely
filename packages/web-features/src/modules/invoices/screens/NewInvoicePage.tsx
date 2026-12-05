import { useInvoicesApi, useInvoiceKeys, useInvoiceNavigate } from "../invoice-runtime";
import { useInvoiceRuntime, useInvoiceDraftGuard, useInvoiceWorkspace } from "../invoice-runtime";
import { flushSync } from "react-dom";
import React, { useState } from "react";

import { useTranslation } from "react-i18next";
import { useForm, FormProvider } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { InvoiceFooter } from "../components/InvoiceFooter";
import {
  invoiceFormSchema,
  toCreateInvoiceInput,
  getDefaultInvoiceFormValues,
  type InvoiceFormData,
} from "../schemas/invoice-form.schema";
import type { InvoiceStatus } from "@corely/contracts";

// Sub-components
import { CustomerSelection } from "../components/invoice-form/CustomerSelection";
import { InvoiceMetadata } from "../components/invoice-form/InvoiceMetadata";
import { InvoiceLineItems } from "../components/invoice-form/InvoiceLineItems";
import { InvoiceTotals } from "../components/invoice-form/InvoiceTotals";
import { InvoiceNotes } from "../components/invoice-form/InvoiceNotes";
import { InvoiceAppointmentDialog } from "../components/invoice-appointment-dialog";

const FREELANCER_INFO = {
  name: "Manh Ha Doan",
  address: "Wolfsberger Str. 11",
  postalCode: "12623",
  city: "Berlin",
  country: "Germany",
};

import { generateInvoiceNumber } from "../utils/invoice-generators";

export default function NewInvoicePage() {
  const runtime = useInvoiceRuntime();
  const { activeWorkspace } = useInvoiceWorkspace();
  const invoicesApi = useInvoicesApi();
  const invoiceQueryKeys = useInvoiceKeys();
  const { t, i18n } = useTranslation();
  const locale = i18n.t("common.locale");
  const navigate = useInvoiceNavigate();
  const queryClient = useQueryClient();

  const [appointmentOpen, setAppointmentOpen] = useState(false);

  const methods = useForm<InvoiceFormData>({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: {
      ...getDefaultInvoiceFormValues(),
      invoiceNumber: generateInvoiceNumber(),
    },
  });

  const {
    handleSubmit,
    formState: { isSubmitting, isDirty },
    setValue,
    watch,
  } = methods;
  const savesDraft = watch("currency") === "VND";
  useInvoiceDraftGuard("invoice-new", methods.formState.isDirty);

  // Submit mutation
  const createInvoiceMutation = useMutation({
    mutationFn: async (data: InvoiceFormData) => {
      const input = toCreateInvoiceInput({
        ...data,
        legalEntityId:
          data.currency === "VND" ? activeWorkspace?.legalEntityId : data.legalEntityId,
      });
      return invoicesApi.createInvoice(input);
    },
    onError: (error) => {
      console.error("Error creating invoice:", error);
      toast.error(t("common.error"));
    },
  });

  const runStatusFlow = React.useCallback(
    async (
      invoiceId: string,
      currentStatus: InvoiceStatus,
      desiredStatus: InvoiceStatus,
      paymentMethodId?: string
    ) => {
      if (desiredStatus === currentStatus) {
        return currentStatus;
      }

      try {
        if (desiredStatus === "ISSUED") {
          await invoicesApi.finalizeInvoice(invoiceId, paymentMethodId);
          return "ISSUED";
        }
        if (desiredStatus === "SENT") {
          if (currentStatus === "DRAFT") {
            await invoicesApi.finalizeInvoice(invoiceId, paymentMethodId);
          }
          await invoicesApi.sendInvoice(invoiceId);
          return "SENT";
        }
        if (desiredStatus === "CANCELED") {
          await invoicesApi.cancelInvoice(invoiceId, t("invoices.status.cancelReason"));
          return "CANCELED";
        }
        return currentStatus;
      } catch (err) {
        console.error("Status change failed", err);
        toast.error(t("invoices.status.updateFailed"));
        return currentStatus;
      }
    },
    [t]
  );

  const onSubmit = async (data: InvoiceFormData) => {
    try {
      const invoice = await createInvoiceMutation.mutateAsync(data);
      const targetStatus = data.currency === "VND" ? "DRAFT" : "ISSUED";
      const finalStatus = await runStatusFlow(
        invoice.id,
        invoice.status ?? "DRAFT",
        targetStatus,
        data.paymentMethodId
      );
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
      const successMessage =
        targetStatus === "DRAFT"
          ? "common.success"
          : finalStatus === targetStatus
            ? "invoices.created"
            : "invoices.savedUnchanged";
      toast.success(t(successMessage));
      flushSync(() => {
        methods.reset(data);
        runtime?.registerDraft("invoice-new", false);
      });
      navigate("/invoices");
    } catch {
      // handled in mutation callbacks
    }
  };

  return (
    <FormProvider {...methods}>
      <div className={runtime ? "min-w-0 space-y-6" : "p-6 lg:p-8 space-y-6 animate-fade-in"}>
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => navigate("/invoices")}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <h1 className="text-h1 text-foreground">{t("invoices.createNewInvoice")}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              onClick={() => setAppointmentOpen(true)}
              disabled={isDirty || isSubmitting || createInvoiceMutation.isPending}
            >
              {t("invoiceAppointment.title")}
            </Button>
            <Button
              variant="outline"
              onClick={() => navigate("/invoices")}
              disabled={isSubmitting || createInvoiceMutation.isPending}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="accent"
              onClick={handleSubmit(onSubmit)}
              data-testid="submit-invoice-button"
              disabled={isSubmitting || createInvoiceMutation.isPending}
            >
              {isSubmitting || createInvoiceMutation.isPending
                ? t("invoices.creating")
                : t(savesDraft ? "invoices.saveDraft" : "invoices.createInvoice")}
            </Button>
          </div>
        </div>

        <form data-testid="invoice-form" onSubmit={handleSubmit(onSubmit)}>
          <Card>
            <CardContent className="p-4 sm:p-8 space-y-8">
              {/* Header with addresses */}
              <div className="space-y-6">
                {/* Your address */}
                <div className="text-sm text-muted-foreground border-b border-dashed border-border pb-4">
                  {runtime ? (
                    runtime.workspace.name
                  ) : (
                    <>
                      {FREELANCER_INFO.name} | {FREELANCER_INFO.address} |{" "}
                      {FREELANCER_INFO.postalCode} {FREELANCER_INFO.city}, {FREELANCER_INFO.country}
                    </>
                  )}
                </div>

                {/* Billed to & Invoice metadata */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  {/* Left column - Billed to */}
                  <CustomerSelection />

                  {/* Right column - Invoice metadata */}
                  <InvoiceMetadata onGenerateInvoiceNumber={generateInvoiceNumber} />
                </div>
              </div>

              {/* Line items table */}
              <InvoiceLineItems locale={locale} />

              {/* Notes and Totals */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                <InvoiceNotes />
                <InvoiceTotals locale={locale} />
              </div>

              {/* Footer */}
              <InvoiceFooter
                paymentMethodId={watch("paymentMethodId")}
                onPaymentMethodSelect={(id) => setValue("paymentMethodId", id)}
              />
            </CardContent>
          </Card>
        </form>
        {appointmentOpen && <InvoiceAppointmentDialog onClose={() => setAppointmentOpen(false)} />}
      </div>
    </FormProvider>
  );
}
