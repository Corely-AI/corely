import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createIdempotencyKey } from "@corely/api-client";
import {
  currencyMinorUnitDigits,
  invoiceAmountLimit,
  type InvoiceDto,
  type InvoiceReceiptChannel,
} from "@corely/contracts";
import { useOptionalAuth } from "@corely/web-shared/lib/auth-provider";
import {
  formatMinorUnitDecimal,
  parseMinorUnitDecimal,
} from "@corely/web-shared/shared/lib/money-amount";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { SettlementKind } from "../components/InvoicePaymentDialog";
import { useInvoiceKeys, useInvoicesApi } from "../invoice-runtime";
import { invoiceActionError } from "../utils/invoice-action-error";

type SettlementIntent = {
  key: string;
  latestAttempt: number;
};

// The focused Invoice route remounts its dialog while requests may still be in flight.
const settlementIntents = new WeakMap<QueryClient, Map<string, SettlementIntent>>();

export function useInvoiceSettlement(invoice: InvoiceDto | undefined) {
  const invoicesApi = useInvoicesApi();
  const keys = useInvoiceKeys();
  const queryClient = useQueryClient();
  const actorId = useOptionalAuth()?.user?.userId;
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [settlementKind, setSettlementKind] = useState<SettlementKind>("payment");
  const [creditReference, setCreditReference] = useState("");
  const [receiptChannel, setReceiptChannel] = useState<InvoiceReceiptChannel>();
  const inFlight = useRef(false);
  const generation = useRef(0);
  const identity = JSON.stringify([actorId, keys.detail(invoice?.id ?? "")]);
  const dueCents = invoice?.totals.dueCents ?? 0;
  const currency = invoice?.currency ?? "EUR";
  const digits = currencyMinorUnitDigits(currency);
  const ledgerLinked = Boolean(invoice?.accountingTrace);
  const timeZone = ledgerLinked ? "Asia/Ho_Chi_Minh" : (invoice?.receivablesTimeZone ?? "UTC");

  useLayoutEffect(() => {
    inFlight.current = false;
    setOpen(false);
    setIsProcessing(false);
    setPaymentAmount("");
    setPaymentDate("");
    setPaymentNote("");
    setSettlementKind("payment");
    setCreditReference("");
    setReceiptChannel(undefined);
    return () => {
      generation.current++;
    };
  }, [identity]);

  const openDialog = useCallback(() => {
    setSettlementKind("payment");
    setPaymentAmount(dueCents > 0 ? formatMinorUnitDecimal(dueCents, digits) : "");
    setPaymentDate(
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date())
    );
    setOpen(true);
  }, [dueCents, digits, timeZone]);

  const onOpenChange = (nextOpen: boolean) => {
    if (!inFlight.current) {
      setOpen(nextOpen);
    }
  };

  const onSave = async () => {
    if (!invoice || inFlight.current) {
      return;
    }
    const amountCents = parseMinorUnitDecimal(paymentAmount, digits);
    if (
      amountCents === undefined ||
      amountCents <= 0 ||
      amountCents > invoiceAmountLimit(currency)
    ) {
      toast.error(
        t(currency === "VND" ? "invoices.invalidWholeDongPayment" : "invoices.errors.invalidAmount")
      );
      return;
    }
    const approvedCredit = settlementKind === "credit" ? creditReference.trim() : undefined;
    if (settlementKind === "credit" && !approvedCredit) {
      toast.error(t("invoices.receivables.invalidCredit"));
      return;
    }
    if (ledgerLinked && (!receiptChannel || !paymentDate)) {
      toast.error(t("invoices.accounting.receiptDetailsRequired"));
      return;
    }
    const payload = {
      invoiceId: invoice.id,
      amountCents,
      paidAt: paymentDate
        ? new Date(ledgerLinked ? `${paymentDate}T00:00:00+07:00` : paymentDate).toISOString()
        : undefined,
      note: paymentNote || undefined,
      creditReference: approvedCredit,
      receiptChannel: ledgerLinked ? receiptChannel : undefined,
    };
    const intent = JSON.stringify([identity, payload]);
    const intents = settlementIntents.get(queryClient) ?? new Map<string, SettlementIntent>();
    let submission = intents.get(intent);
    if (!submission) {
      if (amountCents > dueCents) {
        toast.error(t("invoices.receivables.amountExceedsBalance"));
        return;
      }
      submission = {
        key: createIdempotencyKey(),
        latestAttempt: 0,
      };
      intents.set(intent, submission);
      settlementIntents.set(queryClient, intents);
    }
    const attempt = ++submission.latestAttempt;
    inFlight.current = true;
    setIsProcessing(true);
    const submittedGeneration = generation.current;
    const detailKey = keys.detail(invoice.id);
    const invoiceListKey = keys.all();
    try {
      await invoicesApi.recordPayment({ ...payload, idempotencyKey: submission.key });
      if (attempt === submission.latestAttempt && intents.get(intent) === submission) {
        intents.delete(intent);
      }
      void queryClient.invalidateQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: invoiceListKey });
      if (generation.current !== submittedGeneration) {
        return;
      }
      setOpen(false);
      setPaymentNote("");
      setCreditReference("");
      setSettlementKind("payment");
      setReceiptChannel(undefined);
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
      receiptChannel,
      ledgerLinked,
      onPaymentAmountChange: setPaymentAmount,
      onPaymentDateChange: setPaymentDate,
      onPaymentNoteChange: setPaymentNote,
      onSettlementKindChange: setSettlementKind,
      onCreditReferenceChange: setCreditReference,
      onReceiptChannelChange: setReceiptChannel,
      onSave,
      isProcessing,
      dueCents,
    },
  };
}
