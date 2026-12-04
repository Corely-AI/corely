import type { TransactionContext } from "@corely/kernel";
import type { CrmMailboxDto, CrmMailMessageDto, CrmMailThreadDto } from "@corely/contracts";
import type { NormalizedEmailMessage } from "@corely/integrations-core";

export interface CrmMailboxRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  integrationConnectionId: string;
  providerKind: string;
  address: string;
  displayName?: string | null;
  syncCursor?: string | null;
  syncVersion?: number;
}

export interface CrmMailboxRepositoryPort {
  createMailbox(input: {
    tenantId: string;
    workspaceId: string;
    integrationConnectionId: string;
    providerKind: string;
    address: string;
    displayName?: string | null;
  }): Promise<CrmMailboxDto>;

  listMailboxes(tenantId: string, workspaceId: string): Promise<CrmMailboxDto[]>;
  listMessages(
    tenantId: string,
    workspaceId: string,
    mailboxId: string
  ): Promise<CrmMailMessageDto[]>;
  findMailboxById(tenantId: string, mailboxId: string): Promise<CrmMailboxRecord | null>;

  findMessageById(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    messageId: string,
    tx?: TransactionContext
  ): Promise<CrmMailMessageDto | null>;

  createOutgoingMessage(
    input: {
      tenantId: string;
      workspaceId: string;
      mailboxId: string;
      externalMessageId: string;
      acceptedAt?: string;
      subject: string;
      to: Array<{ name?: string | null; email: string }>;
      cc: Array<{ name?: string | null; email: string }>;
      bcc: Array<{ name?: string | null; email: string }>;
    },
    tx?: TransactionContext
  ): Promise<CrmMailMessageDto>;

  upsertSyncedMessages(input: {
    tenantId: string;
    workspaceId: string;
    mailboxId: string;
    messages: NormalizedEmailMessage[];
    expectedCursor?: string | null;
    expectedSyncVersion?: number;
    cursor?: string | null;
  }): Promise<{
    mailbox: CrmMailboxDto;
    threads: CrmMailThreadDto[];
    messages: CrmMailMessageDto[];
  }>;
}

export const CRM_MAILBOX_REPOSITORY_PORT = "crm-mail/mailbox-repository";
