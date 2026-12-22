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

export interface MailboxOutreachCallbacks {
  onBounce?: (originalId: string, receivedAt: Date, tx: TransactionContext) => Promise<void>;
  onReply?: (
    originalId: string,
    reply: { id: string; mailboxId: string; receivedAt: string },
    tx: TransactionContext
  ) => Promise<void>;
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
  findResendRecipients(tenantId: string, address: string): Promise<CrmMailboxRecord[]>;
  findMailboxById(tenantId: string, mailboxId: string): Promise<CrmMailboxRecord | null>;

  findOutboundMailboxId(
    tenantId: string,
    workspaceId: string,
    messageId: string
  ): Promise<string | null>;

  replyContext(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    messageId: string,
    tx?: TransactionContext
  ): Promise<{
    externalMessageId: string;
    externalThreadId: string;
    internetMessageId?: string;
    graphReplySafe: boolean;
  } | null>;

  findSentMessage(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    externalId: string
  ): Promise<CrmMailMessageDto | null>;

  findMessageById(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    messageId: string,
    tx?: TransactionContext
  ): Promise<CrmMailMessageDto | null>;

  lockDeliveryEvent(
    tenantId: string,
    workspaceId: string,
    providerMessageId: string,
    tx: TransactionContext
  ): Promise<void>;

  createOutgoingMessage(
    input: {
      tenantId: string;
      workspaceId: string;
      mailboxId: string;
      externalMessageId: string;
      externalThreadId?: string;
      acceptedAt?: string;
      subject: string;
      from?: string;
      bodyPreview?: string;
      to: Array<{ name?: string | null; email: string }>;
      cc: Array<{ name?: string | null; email: string }>;
      bcc: Array<{ name?: string | null; email: string }>;
    },
    tx?: TransactionContext
  ): Promise<CrmMailMessageDto>;

  lockSync(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    tx: TransactionContext
  ): Promise<void>;

  reconcileSyncedOutcomes(
    tenantId: string,
    workspaceId: string,
    original: CrmMailMessageDto,
    callbacks: MailboxOutreachCallbacks,
    tx: TransactionContext
  ): Promise<void>;

  upsertSyncedMessages(
    input: MailboxOutreachCallbacks & {
      tenantId: string;
      workspaceId: string;
      mailboxId: string;
      messages: NormalizedEmailMessage[];
      expectedCursor?: string | null;
      expectedSyncVersion?: number;
      cursor?: string | null;
      preserveCheckpoint?: boolean;
    }
  ): Promise<{
    mailbox: CrmMailboxDto;
    threads: CrmMailThreadDto[];
    messages: CrmMailMessageDto[];
  }>;
}

export const CRM_MAILBOX_REPOSITORY_PORT = "crm-mail/mailbox-repository";
