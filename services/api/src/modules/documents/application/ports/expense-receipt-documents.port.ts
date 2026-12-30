import type { TransactionContext } from "@corely/kernel";
import type { StagedVendorBillDocument } from "./vendor-bill-documents.port";

export type ExpenseReceiptDocumentOwner = {
  tenantId: string;
  workspaceId: string;
  receiptId: string;
};

export interface ExpenseReceiptDocumentsPort {
  /** Pass an attempt ID when attempts for one receipt can overlap. Each then stores its own object. */
  stage(
    owner: ExpenseReceiptDocumentOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId?: string
  ): Promise<StagedVendorBillDocument>;
  register(
    owner: ExpenseReceiptDocumentOwner,
    document: StagedVendorBillDocument,
    tx: TransactionContext
  ): Promise<void>;
  /** The stored original, for server-side reading. */
  read(owner: ExpenseReceiptDocumentOwner): Promise<Buffer | null>;
  discardUnregistered(owner: ExpenseReceiptDocumentOwner): Promise<void>;
  /** Removes only what this attempt staged, and only if no document registered it. */
  discardUnregisteredAttempt(owner: ExpenseReceiptDocumentOwner, attemptId: string): Promise<void>;
  hasRegisteredOriginal(
    owner: ExpenseReceiptDocumentOwner,
    tx: TransactionContext
  ): Promise<boolean>;
  downloadUrl(owner: ExpenseReceiptDocumentOwner): Promise<{ url: string } | null>;
}

export const EXPENSE_RECEIPT_DOCUMENTS = "documents/expense-receipt-documents";
