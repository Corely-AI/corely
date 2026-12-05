import { moneyAmountFromStorage } from "@corely/contracts";
import type { LocalDate } from "@corely/kernel";
import type { Prisma } from "@prisma/client";
import { InvoiceAggregate } from "../../domain/invoice.aggregate";
import type {
  InvoiceLine,
  InvoicePayment,
  InvoiceSourceType,
  IssuerSnapshot,
  PaymentDetailsSnapshot,
  TaxSnapshot,
} from "../../domain/invoice.types";

type InvoiceWithAmounts = Prisma.InvoiceGetPayload<{
  include: { lines: true; payments: true; credits: true };
}>;

const fromPrismaDate = (value: Date | null | undefined): LocalDate | null =>
  value ? (value.toISOString().slice(0, 10) as LocalDate) : null;

export function mapPrismaInvoiceToAggregate(data: InvoiceWithAmounts): InvoiceAggregate {
  const serviceStart = fromPrismaDate(data.serviceDateStart);
  const serviceEnd = fromPrismaDate(data.serviceDateEnd);
  const lineItems: InvoiceLine[] = data.lines.map((line) => ({
    id: line.id,
    description: line.description,
    qty: line.draftQuantity ?? line.qty,
    unitPriceCents: moneyAmountFromStorage(line.unitPriceMinor ?? line.unitPriceCents),
    ...(line.vietnamVatClassificationId && {
      vietnamVatClassificationId: line.vietnamVatClassificationId,
    }),
  }));
  const payments: InvoicePayment[] = data.payments.map((payment) => ({
    id: payment.id,
    amountCents: moneyAmountFromStorage(payment.amountMinor ?? payment.amountCents),
    paidAt: payment.paidAt,
    note: payment.note ?? undefined,
    idempotencyKey: payment.idempotencyKey ?? undefined,
    receiptChannel: payment.receiptChannel ?? undefined,
  }));

  return new InvoiceAggregate({
    id: data.id,
    tenantId: data.tenantId,
    customerPartyId: data.customerPartyId ?? "",
    currency: data.currency,
    notes: data.notes ?? null,
    terms: data.terms ?? null,
    number: data.number ?? null,
    status: data.status,
    lineItems,
    payments,
    credits: data.credits.map(({ id, amountCents, amountMinor, appliedAt, reference, note }) => ({
      id,
      amountCents: moneyAmountFromStorage(amountMinor ?? amountCents),
      appliedAt,
      reference,
      note: note ?? undefined,
    })),
    issuedAt: data.issuedAt,
    invoiceDate: fromPrismaDate(data.invoiceDate ?? null),
    servicePeriod:
      serviceStart && serviceEnd ? { startDate: serviceStart, endDate: serviceEnd } : null,
    dueDate: fromPrismaDate(data.dueDate ?? null),
    sentAt: data.sentAt ?? null,
    billToName: data.billToName ?? null,
    billToEmail: data.billToEmail ?? null,
    billToVatId: data.billToVatId ?? null,
    billToAddressLine1: data.billToAddressLine1 ?? null,
    billToAddressLine2: data.billToAddressLine2 ?? null,
    billToCity: data.billToCity ?? null,
    billToPostalCode: data.billToPostalCode ?? null,
    billToCountry: data.billToCountry ?? null,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    revision: data.revision,
    hiddenFromList: data.hiddenFromList,
    pdfStorageKey: data.pdfStorageKey ?? null,
    pdfGeneratedAt: data.pdfGeneratedAt ?? null,
    pdfSourceVersion: data.pdfSourceVersion ?? null,
    pdfStatus: data.pdfStatus ?? "NONE",
    pdfFailureReason: data.pdfFailureReason ?? null,
    sourceType: (data.sourceType as InvoiceSourceType | null) ?? null,
    sourceId: data.sourceId ?? null,
    documentAmountScale: data.documentAmountScale,
    releasedRejectedCorrectionAt: data.releasedRejectedCorrectionAt,
    paymentDetails: (data.paymentDetails as PaymentDetailsSnapshot) ?? null,
    taxSnapshot: (data.taxSnapshot as TaxSnapshot | null) ?? null,
    issuerSnapshot: (data.issuerSnapshot as IssuerSnapshot | null) ?? null,
    paymentSnapshot: (data.paymentSnapshot as PaymentDetailsSnapshot) ?? null,
    legalEntityId: data.legalEntityId ?? null,
    paymentMethodId: data.paymentMethodId ?? null,
  });
}
