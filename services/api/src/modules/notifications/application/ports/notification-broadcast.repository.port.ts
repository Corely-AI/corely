import type { NotificationBroadcastAudience } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export interface BroadcastScope {
  tenantId: string;
  workspaceId: string;
}

export interface BroadcastRecord {
  id: string;
  createdByUserId: string;
  title: string;
  body: string;
  destination: string | null;
  audienceKind: NotificationBroadcastAudience["kind"];
  recipientUserIds: string[];
  expiresAt: Date;
  sentAt: Date | null;
}

export interface NotificationBroadcastRepositoryPort {
  /** Saves a reviewed draft and drops the author's expired ones. */
  saveDraft(
    scope: BroadcastScope,
    draft: Omit<BroadcastRecord, "sentAt">,
    now: Date
  ): Promise<void>;
  /** Claims a valid draft once. Returns null if it is unknown, expired or already sent. */
  claimDraft(
    scope: BroadcastScope,
    userId: string,
    id: string,
    now: Date,
    tx: TransactionContext
  ): Promise<BroadcastRecord | null>;
  findSent(scope: BroadcastScope, userId: string, id: string): Promise<BroadcastRecord | null>;
  listSent(
    scope: BroadcastScope,
    page: number,
    pageSize: number
  ): Promise<{ items: BroadcastRecord[]; total: number }>;
  /** Inbox rows created so far, keyed by notification dedupe key. */
  countDelivered(scope: BroadcastScope, dedupeKeys: string[]): Promise<Map<string, number>>;
}

export const NOTIFICATION_BROADCAST_REPOSITORY = Symbol("NOTIFICATION_BROADCAST_REPOSITORY");
