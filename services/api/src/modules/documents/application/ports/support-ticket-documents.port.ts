import type { TransactionContext } from "@corely/kernel";

export { SUPPORT_TICKET_DOCUMENT_PREFIX } from "@corely/domain";

export type SupportTicketDocumentOwner = { tenantId: string; workspaceId: string; id: string };
export type StagedSupportTicketDocument = {
  filename: string;
  contentType: string;
  sizeBytes: number;
  objectKey: string;
};

/**
 * Private files of internal support tickets. Generic document APIs refuse their ids; callers
 * must authorize access to the ticket before asking for a download link.
 */
export abstract class SupportTicketDocuments {
  abstract stage(
    owner: SupportTicketDocumentOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId: string
  ): Promise<StagedSupportTicketDocument>;
  abstract register(
    owner: SupportTicketDocumentOwner,
    document: StagedSupportTicketDocument,
    tx: TransactionContext,
    id: string
  ): Promise<void>;
  abstract discardUnregisteredAttempt(
    owner: SupportTicketDocumentOwner,
    attemptId: string
  ): Promise<void>;
  abstract downloadUrl(owner: SupportTicketDocumentOwner, id: string): Promise<string | null>;
}
