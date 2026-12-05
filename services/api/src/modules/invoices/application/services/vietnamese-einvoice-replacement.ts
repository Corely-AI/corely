import type { InvoiceAggregate } from "../../domain/invoice.aggregate";
import type { VietnameseEInvoiceRecord } from "../ports/vietnamese-einvoice-records.port";

export type ElectronicReplacementProof =
  | { legalEntityId: string; xmlSha256: string }
  | { legalEntityId: string; originalInvoiceId: string };

export function rejectedReplacementOriginalId(
  invoice: InvoiceAggregate,
  record: VietnameseEInvoiceRecord | null
) {
  if (
    invoice.sourceType !== "invoice_correction" ||
    !invoice.sourceId ||
    !invoice.number ||
    !invoice.issuedAt ||
    invoice.payments.length ||
    invoice.credits.length ||
    !record ||
    record.legalEntityId !== invoice.legalEntityId ||
    record.status.status !== "REJECTED" ||
    record.status.originalInvoiceId !== invoice.sourceId ||
    record.status.authority ||
    record.providerNumber ||
    record.status.xml ||
    !record.payload.replaces
  ) {
    return undefined;
  }
  return invoice.sourceId;
}

export function matchesUnreplacedOriginal(
  original: VietnameseEInvoiceRecord | null,
  replacement: VietnameseEInvoiceRecord
) {
  const authority = original?.status.authority;
  const replaces = replacement.payload.replaces;
  return Boolean(
    original &&
    original.legalEntityId === replacement.legalEntityId &&
    original.status.invoiceId === replacement.status.originalInvoiceId &&
    original.status.status === "ACCEPTED" &&
    !original.status.originalInvoiceId &&
    !original.status.replacedByInvoiceId &&
    original.status.xml &&
    authority?.number &&
    replaces?.number === authority.number &&
    replaces.series === authority.series &&
    replaces.issueDate === authority.issueDate
  );
}
