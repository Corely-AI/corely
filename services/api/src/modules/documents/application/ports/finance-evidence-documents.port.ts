import type { TransactionContext } from "@corely/kernel";
import type { FinanceDocumentFile } from "@corely/contracts";
import type { StagedVendorBillDocument } from "./vendor-bill-documents.port";

export type FinanceEvidenceScope = { tenantId: string; workspaceId: string };
export type FinanceEvidenceOwner = FinanceEvidenceScope & {
  kind: "VENDOR_BILL_PAYMENT" | "CLAIM_REIMBURSEMENT" | "VENDOR_BILL" | "EXPENSE";
  id: string;
};

export const FINANCE_EVIDENCE_DOCUMENTS = "documents/finance-evidence";

export interface FinanceEvidenceDocumentsPort {
  stage(
    scope: FinanceEvidenceScope,
    uploadId: string,
    input: { filename: string; contentType: string; bytes: Buffer }
  ): Promise<StagedVendorBillDocument>;
  register(
    scope: FinanceEvidenceScope,
    uploadId: string,
    staged: StagedVendorBillDocument,
    tx: TransactionContext,
    options?: { generated?: boolean }
  ): Promise<string>;
  /** Call after the caller’s registration transaction settles. Each stage has its own attempt. */
  discardStaged?(
    scope: FinanceEvidenceScope,
    uploadId: string,
    staged: StagedVendorBillDocument
  ): Promise<void>;
  /** Authorize the source document and the owner record before calling. */
  attachExisting(
    owner: FinanceEvidenceOwner,
    documentId: string,
    tx: TransactionContext
  ): Promise<boolean>;
  /** Authorize the owning record before reading or signing its files. */
  list(owner: FinanceEvidenceOwner): Promise<FinanceDocumentFile[]>;
  /** Select one supporting title per previously authorized owner on a catalog page. */
  previewTitles(
    scope: FinanceEvidenceScope,
    kind: "VENDOR_BILL" | "EXPENSE",
    ownerIds: readonly string[],
    search?: string
  ): Promise<ReadonlyMap<string, string>>;
  downloadUrl(owner: FinanceEvidenceOwner, fileId: string): Promise<{ url: string } | null>;
}
