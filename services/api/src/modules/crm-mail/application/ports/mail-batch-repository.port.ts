import type {
  CrmMailBatchCounts,
  CrmMailBatchRecipientStatus,
  CrmMailBatchStatus,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type MailBatchScope = { tenantId: string; workspaceId: string };

export interface StoredMailBatch {
  id: string;
  tenantId: string;
  workspaceId: string;
  mailboxId: string;
  segmentId: string;
  segmentName: string | null;
  subject: string;
  text: string | null;
  html: string | null;
  status: CrmMailBatchStatus;
  ratePerMinute: number;
  idempotencyKey: string;
  createdByUserId: string;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  completedAt: Date | null;
  nextDispatchAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredMailBatchRecipient {
  id: string;
  tenantId: string;
  workspaceId: string;
  batchId: string;
  partyId: string;
  email: string | null;
  status: CrmMailBatchRecipientStatus;
  attempts: number;
  leaseUntil: Date | null;
  providerMessageId: string | null;
  sentAt: Date | null;
}

export interface MailBatchRepositoryPort {
  findByKey(
    scope: MailBatchScope,
    key: string,
    tx?: TransactionContext
  ): Promise<StoredMailBatch | null>;
  create(
    value: Omit<
      StoredMailBatch,
      | "id"
      | "status"
      | "approvedByUserId"
      | "approvedAt"
      | "completedAt"
      | "nextDispatchAt"
      | "createdAt"
      | "updatedAt"
    >,
    tx: TransactionContext
  ): Promise<StoredMailBatch>;
  findById(
    scope: MailBatchScope,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredMailBatch | null>;
  list(scope: MailBatchScope): Promise<StoredMailBatch[]>;
  /** Serializes approval, dispatch and cancel for one batch inside a transaction. */
  lock(scope: MailBatchScope, id: string, tx: TransactionContext): Promise<void>;
  update(
    scope: MailBatchScope,
    id: string,
    patch: Partial<
      Pick<
        StoredMailBatch,
        "status" | "approvedByUserId" | "approvedAt" | "completedAt" | "nextDispatchAt"
      >
    >,
    tx?: TransactionContext
  ): Promise<void>;
  counts(scope: MailBatchScope, batchIds: string[]): Promise<Map<string, CrmMailBatchCounts>>;
  addRecipients(
    scope: MailBatchScope,
    batchId: string,
    rows: Array<{ partyId: string; email: string | null; status: CrmMailBatchRecipientStatus }>,
    tx: TransactionContext
  ): Promise<void>;
  /**
   * Moves up to `limit` PENDING recipients to SENDING with a lease and returns them. Concurrent
   * dispatchers never claim the same recipient.
   */
  claim(
    scope: MailBatchScope,
    batchId: string,
    limit: number,
    leaseUntil: Date,
    tx: TransactionContext
  ): Promise<StoredMailBatchRecipient[]>;
  /** When the batch last handed a message to the provider; null before the first send. */
  lastSentAt(scope: MailBatchScope, batchId: string, tx: TransactionContext): Promise<Date | null>;
  hasInFlight(scope: MailBatchScope, batchId: string, tx: TransactionContext): Promise<boolean>;
  /** Recipients left in SENDING after their lease expired (a crashed dispatch). */
  expiredLeases(
    scope: MailBatchScope,
    batchId: string,
    now: Date,
    tx: TransactionContext
  ): Promise<StoredMailBatchRecipient[]>;
  updateRecipient(
    scope: MailBatchScope,
    id: string,
    patch: Partial<
      Pick<
        StoredMailBatchRecipient,
        "status" | "leaseUntil" | "providerMessageId" | "sentAt" | "attempts"
      >
    > & { lastEventAt?: Date },
    /** Only update when the recipient is currently in one of these states. */
    from?: CrmMailBatchRecipientStatus[],
    tx?: TransactionContext
  ): Promise<boolean>;
  findRecipient(
    scope: MailBatchScope,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredMailBatchRecipient | null>;
  /** Provider message IDs are unique per provider send; used by delivery webhooks. */
  findRecipientByProviderMessageId(
    providerMessageId: string
  ): Promise<StoredMailBatchRecipient | null>;
  /** Recipients still waiting or in flight. */
  openRecipients(scope: MailBatchScope, batchId: string): Promise<number>;
  cancelPending(scope: MailBatchScope, batchId: string, tx: TransactionContext): Promise<number>;
}

export const emptyMailBatchCounts = (): CrmMailBatchCounts => ({
  recipients: 0,
  pending: 0,
  sent: 0,
  delivered: 0,
  failed: 0,
  bounced: 0,
  complained: 0,
  unsubscribed: 0,
  skippedSuppressed: 0,
  skippedNotPermitted: 0,
  skippedNoEmail: 0,
  canceled: 0,
});

export const MAIL_BATCH_REPOSITORY = "crm-mail/batch-repository";
