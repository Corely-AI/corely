import { Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import {
  SUPPORT_TICKET_DOCUMENT_PREFIX,
  SupportTicketDocuments,
  type StagedSupportTicketDocument,
  type SupportTicketDocumentOwner,
} from "../../application/ports/support-ticket-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

@Injectable()
export class SupportTicketDocumentsAdapter extends SupportTicketDocuments {
  constructor(private readonly originals: PrivateEmailOriginalsAdapter) {
    super();
  }

  stage(
    owner: SupportTicketDocumentOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId: string
  ) {
    return this.originals.stage(owner, input, "support-tickets", attemptId);
  }

  discardUnregisteredAttempt(owner: SupportTicketDocumentOwner, attemptId: string) {
    return this.originals.discardUnregisteredAttempt(owner, "support-tickets", attemptId);
  }

  register(
    owner: SupportTicketDocumentOwner,
    document: StagedSupportTicketDocument,
    tx: TransactionContext,
    id: string
  ) {
    return this.originals.register(owner, document, tx, id);
  }

  async downloadUrl(owner: SupportTicketDocumentOwner, id: string) {
    if (!id.startsWith(`${SUPPORT_TICKET_DOCUMENT_PREFIX}${owner.id}-`)) {
      return null;
    }
    return (await this.originals.downloadUrl(owner, id))?.url ?? null;
  }
}
