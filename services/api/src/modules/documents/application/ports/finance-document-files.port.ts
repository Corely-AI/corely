import type { FinanceDocumentFile } from "@corely/contracts";

export const FINANCE_DOCUMENT_FILES = "documents/finance-files";

export type FinanceDocumentScope = { tenantId: string; workspaceId: string };

export type FinanceDocumentRead = {
  view: FinanceDocumentFile;
  download(): Promise<{ url: string }>;
};

/** Resolve and sign private files after the caller authorizes their owning record. */
export interface FinanceDocumentFilesPort {
  original(scope: FinanceDocumentScope, documentId: string): Promise<FinanceDocumentRead | null>;
  expenseAttachments(
    scope: FinanceDocumentScope,
    expenseIds: string[]
  ): Promise<Map<string, FinanceDocumentRead[]>>;
  invoice(scope: FinanceDocumentScope, invoiceId: string): Promise<FinanceDocumentRead[]>;
}
