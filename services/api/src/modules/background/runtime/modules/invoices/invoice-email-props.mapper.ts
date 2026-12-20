import type { InvoiceEmailProps } from "@corely/email-templates/invoices";
import { invoiceDocumentAmountScale, invoiceDocumentLineNetCents } from "@corely/contracts";

type BillToFields = {
  billToName?: string | null;
  billToEmail?: string | null;
  billToVatId?: string | null;
  billToAddressLine1?: string | null;
  billToAddressLine2?: string | null;
  billToCity?: string | null;
  billToPostalCode?: string | null;
  billToCountry?: string | null;
};

type InvoiceLineLike = {
  id?: string;
  description: string;
  qty: number;
  draftQuantity?: number | null;
  unitPriceCents: number;
};

type PaymentDetailsLike = {
  type?: string | null;
  label?: string | null;
  accountHolderName?: string | null;
  iban?: string | null;
  bic?: string | null;
  bankName?: string | null;
  referenceText?: string | null;
  instructions?: string | null;
};

type InvoiceLike = BillToFields & {
  sourceType?: string | null;
  number?: string | null;
  currency: string;
  documentAmountScale?: number | null;
  dueDate?: Date | null;
  lines: InvoiceLineLike[];
  taxSnapshot?: unknown;
  paymentSnapshot?: unknown;
  paymentDetails?: unknown;
};

type MapperInput = {
  invoice: InvoiceLike;
  companyName: string;
  customMessage?: string | undefined;
  viewInvoiceUrl?: string | undefined;
  hasPdfAttachment?: boolean;
  locale?: string | undefined;
};

export function mapToInvoiceEmailProps(input: MapperInput): InvoiceEmailProps {
  const { invoice, companyName, customMessage, viewInvoiceUrl, hasPdfAttachment, locale } = input;

  const lockedTotal = readSnapshotAmount(invoice.taxSnapshot, "totalAmountCents");
  const totalAmountCents =
    lockedTotal ??
    invoice.lines.reduce((sum, line) => sum + invoiceDocumentLineNetCents(invoice, line), 0) +
      (readSnapshotAmount(invoice.taxSnapshot, "taxTotalAmountCents") ?? 0);

  const decimalPlaces = invoiceDocumentAmountScale(invoice);
  const formatAmount = (amountMinor: number): string => {
    const isVnd = invoice.currency === "VND";
    return new Intl.NumberFormat(locale ?? (isVnd ? "vi-VN" : "en-US"), {
      style: "currency",
      currency: invoice.currency.toUpperCase(),
      minimumFractionDigits: decimalPlaces,
      maximumFractionDigits: decimalPlaces,
    }).format(amountMinor / 10 ** decimalPlaces);
  };

  // Format date
  const formatDate = (date: Date): string => {
    return new Intl.DateTimeFormat(locale ?? "en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
  };

  const paymentSnapshot =
    toPaymentDetails(invoice.paymentSnapshot) ?? toPaymentDetails(invoice.paymentDetails);

  return {
    invoiceNumber: invoice.number ?? "DRAFT",
    companyName,
    dueDate: invoice.dueDate ? formatDate(invoice.dueDate) : "Upon receipt",
    totalAmount: formatAmount(totalAmountCents),
    currency: invoice.currency.toUpperCase(),
    customerName: invoice.billToName ?? "Customer",
    customMessage,
    lines: invoice.lines.map((line: InvoiceLineLike) => ({
      description: line.description,
      quantity: line.draftQuantity ?? line.qty,
      unitPrice: formatAmount(line.unitPriceCents),
      amount: formatAmount(invoiceDocumentLineNetCents(invoice, line)),
    })),
    paymentDetails: paymentSnapshot
      ? {
          method: paymentSnapshot.label ?? paymentSnapshot.type ?? undefined,
          accountHolderName: paymentSnapshot.accountHolderName ?? undefined,
          iban: paymentSnapshot.iban ?? undefined,
          bic: paymentSnapshot.bic ?? undefined,
          bankName: paymentSnapshot.bankName ?? undefined,
          referenceText: paymentSnapshot.referenceText ?? undefined,
          instructions: paymentSnapshot.instructions ?? undefined,
        }
      : undefined,
    viewInvoiceUrl,
    hasPdfAttachment,
    locale,
  };
}

function readSnapshotAmount(value: unknown, key: "totalAmountCents" | "taxTotalAmountCents") {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const amount = (value as Partial<Record<typeof key, unknown>>)[key];
  return typeof amount === "number" && Number.isSafeInteger(amount) ? amount : undefined;
}

function toPaymentDetails(value: unknown): PaymentDetailsLike | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const record = value as Record<string, unknown>;

  const accountHolderName =
    typeof record.accountHolderName === "string" ? record.accountHolderName : undefined;
  const iban = typeof record.iban === "string" ? record.iban : undefined;
  const bic = typeof record.bic === "string" ? record.bic : undefined;
  const bankName = typeof record.bankName === "string" ? record.bankName : undefined;
  const referenceText = typeof record.referenceText === "string" ? record.referenceText : undefined;
  const instructions = typeof record.instructions === "string" ? record.instructions : undefined;
  const label = typeof record.label === "string" ? record.label : undefined;
  const type = typeof record.type === "string" ? record.type : undefined;

  if (
    !accountHolderName &&
    !iban &&
    !bic &&
    !bankName &&
    !referenceText &&
    !instructions &&
    !label
  ) {
    return undefined;
  }

  return {
    type,
    label,
    accountHolderName,
    iban,
    bic,
    bankName,
    referenceText,
    instructions,
  };
}
