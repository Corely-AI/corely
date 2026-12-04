import type { CrmNoteAttachment } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const CRM_NOTE_DOCUMENTS = Symbol("CRM_NOTE_DOCUMENTS");
export type CrmNoteDocumentScope = { tenantId: string; workspaceId: string; activityId: string };
export interface CrmNoteDocumentsPort {
  upload(
    scope: CrmNoteDocumentScope,
    input: {
      fileName: string;
      contentType: CrmNoteAttachment["contentType"];
      bytes: Buffer;
    },
    tx: TransactionContext
  ): Promise<CrmNoteAttachment>;
  download(scope: CrmNoteDocumentScope, documentId: string): Promise<Buffer | null>;
  archive(
    scope: CrmNoteDocumentScope,
    documentId: string,
    tx: TransactionContext
  ): Promise<boolean>;
}
