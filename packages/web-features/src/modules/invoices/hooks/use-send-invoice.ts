import { useInvoicesApi, useInvoiceKeys } from "../invoice-runtime";
import { useRef, useState } from "react";
import { createIdempotencyKey, normalizeError } from "@corely/api-client";
import { SessionRequestError } from "@corely/web-shared/session/session-client";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

import type { InvoiceDto } from "@corely/contracts";
import { invoiceActionError } from "../utils/invoice-action-error";

export function useSendInvoice() {
  const invoicesApi = useInvoicesApi();
  const invoiceQueryKeys = useInvoiceKeys();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const [isReminder, setIsReminder] = useState(false);
  const [currentInvoice, setCurrentInvoice] = useState<InvoiceDto | null>(null);
  const sending = useRef(false);
  const deliveryIntents = useRef(new Map<string, string>());

  const openSendDialog = async (
    invoiceOrId: InvoiceDto | string,
    mode: "invoice" | "reminder" = "invoice"
  ) => {
    setIsReminder(mode === "reminder");
    if (typeof invoiceOrId === "string" || mode === "reminder") {
      setIsFetching(true);
      try {
        const data = await invoicesApi.getInvoice(
          typeof invoiceOrId === "string" ? invoiceOrId : invoiceOrId.id
        );
        setCurrentInvoice(data.invoice);
        setIsOpen(true);
      } catch (err) {
        console.error("Failed to fetch invoice for sending", err);
        toast.error(t("invoices.errors.actionFailed"));
      } finally {
        setIsFetching(false);
      }
    } else {
      setCurrentInvoice(invoiceOrId);
      setIsOpen(true);
    }
  };

  const handleSend = async (data: {
    to: string;
    subject: string;
    message: string;
    sendCopy: boolean;
  }) => {
    if (!currentInvoice || sending.current) {
      return;
    }

    sending.current = true;
    setIsSending(true);
    const detailKey = invoiceQueryKeys.detail(currentInvoice.id);
    const updateReminderReview = (latest: InvoiceDto) => {
      setCurrentInvoice(latest);
      if (latest.status !== "SENT" || latest.totals.dueCents === 0 || !latest.dueDate) {
        setIsOpen(false);
      }
      void queryClient.invalidateQueries({ queryKey: detailKey });
      toast.error(t("invoices.receivables.reviewReminderChanged"));
    };
    const reminderChanged = (latest: InvoiceDto) =>
      latest.status !== "SENT" ||
      latest.totals.dueCents !== currentInvoice.totals.dueCents ||
      latest.dueDate !== currentInvoice.dueDate;
    const payload = {
      to: data.to,
      subject: data.subject,
      message: data.message,
      attachPdf: false,
      ...(isReminder ? { reminderDueCents: currentInvoice.totals.dueCents } : {}),
    };
    const fingerprint = JSON.stringify([currentInvoice.id, payload]);
    try {
      // A previous attempt may have finalized/queued the invoice before its response was lost.
      const latest = await invoicesApi.getInvoice(currentInvoice.id);
      if (isReminder && reminderChanged(latest.invoice)) {
        updateReminderReview(latest.invoice);
        return;
      }
      if (!isReminder && latest.invoice.status === "DRAFT") {
        await invoicesApi.finalizeInvoice(currentInvoice.id);
      }
      let idempotencyKey = deliveryIntents.current.get(fingerprint);
      if (!idempotencyKey) {
        idempotencyKey = createIdempotencyKey();
        deliveryIntents.current.set(fingerprint, idempotencyKey);
      }
      const delivery = await invoicesApi.sendInvoice(currentInvoice.id, {
        ...payload,
        idempotencyKey,
      });
      deliveryIntents.current.delete(fingerprint);
      if (delivery?.status === "FAILED" || delivery?.status === "BOUNCED") {
        toast.error(t("invoices.receivables.deliveryError"));
      } else {
        toast.success(t("invoices.receivables.queued"));
      }
      setIsOpen(false);
      void queryClient.invalidateQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all() });
    } catch (err) {
      const status = err instanceof SessionRequestError ? err.status : normalizeError(err).status;
      if (isReminder && status === 409) {
        const latest = await invoicesApi.getInvoice(currentInvoice.id).catch(() => null);
        if (!latest) {
          setIsOpen(false);
          void queryClient.invalidateQueries({ queryKey: detailKey });
        } else if (reminderChanged(latest.invoice)) {
          updateReminderReview(latest.invoice);
          return;
        }
      }
      console.error("Failed to send invoice", err);
      toast.error(invoiceActionError(err, t("invoices.email.sendFailed")));
    } finally {
      sending.current = false;
      setIsSending(false);
    }
  };

  return {
    isOpen,
    setIsOpen,
    isSending,
    isReminder,
    isFetching,
    currentInvoice,
    openSendDialog,
    handleSend,
  };
}
