import { useCallback, useRef, useState } from "react";
import { createIdempotencyKey } from "@corely/api-client";
import type { InvoiceDto } from "@corely/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { SettlementKind } from "../components/InvoicePaymentDialog";
import { useInvoiceKeys, useInvoicesApi } from "../invoice-runtime";
import { invoiceActionError } from "../utils/invoice-action-error";

export function useInvoiceSettlement(invoice: InvoiceDto | undefined) {
  const invoicesApi = useInvoicesApi();
  const keys = useInvoiceKeys();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [settlementKind, setSettlementKind] = useState<SettlementKind>("payment");
  const [creditReference, setCreditReference] = useState("");
  const intents = useRef(new Map<string, string>());
  const inFlight = useRef(false);
  const dueCents = invoice?.totals.dueCents ?? 0;
  const timeZone = invoice?.receivablesTimeZone ?? "UTC";

  const openDialog = useCallback(() => {
    setPaymentAmount(dueCents > 0 ? (dueCents / 100).toFixed(2) : "");
    setPaymentDate(
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date())
    );
    setOpen(true);
  }, [dueCents, timeZone]);

  const onOpenChange = (nextOpen: boolean) => {
    if (!inFlight.current) {
      setOpen(nextOpen);
    }
  };

  const onSave = async () => {
    if (!invoice || inFlight.current) {
      return;
    }
    const amount = paymentAmount.trim();
    const [whole, fraction = ""] = amount.split(".");
    const amountCents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!/^\d+(\.\d{1,2})?$/.test(amount) || amountCents <= 0 || amountCents > 2_147_483_647) {
      toast.error(t("invoices.errors.invalidAmount"));
      return;
    }
    const approvedCredit = settlementKind === "credit" ? creditReference.trim() : undefined;
    if (settlementKind === "credit" && (!approvedCredit || amountCents > dueCents)) {
      toast.error(t("invoices.receivables.invalidCredit"));
      return;
    }
    const payload = {
      invoiceId: invoice.id,
      amountCents,
      paidAt: paymentDate ? new Date(paymentDate).toISOString() : undefined,
      note: paymentNote || undefined,
      creditReference: approvedCredit,
    };
    const intent = JSON.stringify(payload);
    let idempotencyKey = intents.current.get(intent);
    if (!idempotencyKey) {
      idempotencyKey = createIdempotencyKey();
      intents.current.set(intent, idempotencyKey);
    }
    inFlight.current = true;
    setIsProcessing(true);
    try {
      await invoicesApi.recordPayment({ ...payload, idempotencyKey });
      intents.current.delete(intent);
      setOpen(false);
      setPaymentNote("");
      setCreditReference("");
      setSettlementKind("payment");
      void queryClient.invalidateQueries({ queryKey: keys.detail(invoice.id) });
      void queryClient.invalidateQueries({ queryKey: keys.all() });
      toast.success(t("common.success"));
    } catch (error) {
      toast.error(invoiceActionError(error, t("invoices.payments.recordFailed")));
    } finally {
      inFlight.current = false;
      setIsProcessing(false);
    }
  };

  return {
    openDialog,
    dialogProps: {
      open,
      onOpenChange,
      paymentAmount,
      paymentDate,
      paymentNote,
      settlementKind,
      creditReference,
      onPaymentAmountChange: setPaymentAmount,
      onPaymentDateChange: setPaymentDate,
      onPaymentNoteChange: setPaymentNote,
      onSettlementKindChange: setSettlementKind,
      onCreditReferenceChange: setCreditReference,
      onSave,
      isProcessing,
      dueCents,
    },
  };
}
