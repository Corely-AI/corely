import type { TransactionContext } from "@corely/kernel";

export type VendorBillDocumentOwner = { tenantId: string; workspaceId: string; billId: string };
export type StagedVendorBillDocument = {
  filename: string;
  contentType: string;
  sizeBytes: number;
  objectKey: string;
};

export interface VendorBillDocumentsPort {
  stage(
    owner: VendorBillDocumentOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId?: string
  ): Promise<StagedVendorBillDocument>;
  discardUnregisteredAttempt(owner: VendorBillDocumentOwner, attemptId: string): Promise<void>;
  register(
    owner: VendorBillDocumentOwner,
    document: StagedVendorBillDocument,
    tx: TransactionContext
  ): Promise<void>;
  downloadUrl(owner: VendorBillDocumentOwner): Promise<{ url: string } | null>;
  read(
    owner: VendorBillDocumentOwner,
    maxBytes: number
  ): Promise<{ bytes: Buffer; contentType: string } | null>;
}

export const VENDOR_BILL_DOCUMENTS = "documents/vendor-bill-documents";
