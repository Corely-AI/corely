import { useCallback, useLayoutEffect, useRef, useState } from "react";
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
  const generation = useRef(0);
  const identity = JSON.stringify(keys.detail(invoice?.id ?? ""));
  const dueCents = invoice?.totals.dueCents ?? 0;
  const timeZone = invoice?.receivablesTimeZone ?? "UTC";

  useLayoutEffect(() => {
    inFlight.current = false;
    setOpen(false);
    setIsProcessing(false);
    setPaymentAmount("");
    setPaymentDate("");
    setPaymentNote("");
    setSettlementKind("payment");
    setCreditReference("");
    return () => {
      generation.current++;
    };
  }, [identity]);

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
    if (amountCents > dueCents) {
      toast.error(t("invoices.receivables.amountExceedsBalance"));
      return;
    }
    const approvedCredit = settlementKind === "credit" ? creditReference.trim() : undefined;
    if (settlementKind === "credit" && !approvedCredit) {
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
    const intent = JSON.stringify([identity, payload]);
    let idempotencyKey = intents.current.get(intent);
    if (!idempotencyKey) {
      idempotencyKey = createIdempotencyKey();
      intents.current.set(intent, idempotencyKey);
    }
    inFlight.current = true;
    setIsProcessing(true);
    const submittedGeneration = generation.current;
    const detailKey = keys.detail(invoice.id);
    const invoiceListKey = keys.all();
    try {
      await invoicesApi.recordPayment({ ...payload, idempotencyKey });
      intents.current.delete(intent);
      void queryClient.invalidateQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: invoiceListKey });
      if (generation.current !== submittedGeneration) {
        return;
      }
      setOpen(false);
      setPaymentNote("");
      setCreditReference("");
      setSettlementKind("payment");
      toast.success(t("common.success"));
    } catch (error) {
      if (generation.current === submittedGeneration) {
        toast.error(invoiceActionError(error, t("invoices.payments.recordFailed")));
      }
    } finally {
      if (generation.current === submittedGeneration) {
        inFlight.current = false;
        setIsProcessing(false);
      }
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
