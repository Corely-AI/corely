export const INVOICE_PDF_PUBLICATION = Symbol("documents/invoice-pdf-publication");

export type InvoicePdfPublicationTarget = {
  tenantId: string;
  invoiceId: string;
  documentId: string;
  fileId: string;
  documentUpdatedAt: Date;
};

export interface InvoicePdfPublicationPort {
  publish(
    target: InvoicePdfPublicationTarget,
    file: { objectKey: string; sizeBytes: number; sha256: string }
  ): Promise<boolean>;
  fail(target: InvoicePdfPublicationTarget, errorMessage: string): Promise<void>;
}
