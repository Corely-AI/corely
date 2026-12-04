import type { TransactionContext } from "@corely/kernel";
export const CRM_TABULAR_DOCUMENTS = Symbol("CRM_TABULAR_DOCUMENTS");
export type CrmTabularDocumentScope = { tenantId: string; workspaceId: string; jobId: string };
export interface CrmTabularDocumentsPort {
  write(
    scope: CrmTabularDocumentScope,
    kind: "source" | "errors" | "export",
    input: { fileName: string; bytes: Buffer },
    tx: TransactionContext
  ): Promise<string>;
  read(scope: CrmTabularDocumentScope, documentId: string): Promise<Buffer | null>;
  purge(scope: CrmTabularDocumentScope): Promise<void>;
}
