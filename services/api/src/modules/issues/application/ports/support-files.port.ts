import type { TransactionContext } from "@corely/kernel";

type TicketOwner = { tenantId: string; workspaceId: string; id: string };
export interface StagedSupportFile {
  filename: string;
  contentType: string;
  sizeBytes: number;
  objectKey: string;
}

/** Private ticket files, stored by the Documents owner. */
export interface SupportFilesPort {
  stage(
    owner: TicketOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId: string
  ): Promise<StagedSupportFile>;
  register(
    owner: TicketOwner,
    file: StagedSupportFile,
    tx: TransactionContext,
    id: string
  ): Promise<void>;
  discardUnregisteredAttempt(owner: TicketOwner, attemptId: string): Promise<void>;
  downloadUrl(owner: TicketOwner, id: string): Promise<string | null>;
}
export const SUPPORT_FILES = "issues/support-files";
