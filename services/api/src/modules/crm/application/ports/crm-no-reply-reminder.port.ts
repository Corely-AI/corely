import type { TransactionContext } from "@corely/kernel";
import type { CrmNoReplyScanContinuation } from "@corely/contracts";
import type { CrmWorkspaceScope } from "./crm-audience.port";

export type CrmNoReplyReminder = CrmWorkspaceScope & {
  leadId: string;
  messageId: string;
  activityId: string;
  recipient: string;
  partyId: string | null;
  ownerUserId: string;
  sentAt: Date;
  dueAt: Date;
  status: "PENDING" | "SENT" | "CANCELED";
  cancelReason: string | null;
};

export type CrmNoReplyMailboxRefresh =
  | { status: "complete"; scanCompleted: boolean }
  | { status: "continue" | "retry"; continuation?: CrmNoReplyScanContinuation };

export type CrmNoReplyCancellation =
  | { reason: "REPLY"; workspaceId: string; leadId: string; receivedAt: Date }
  | { reason: "BOUNCE"; workspaceId: string; activityId: string }
  | { reason: "OPT_OUT"; workspaceId: string; recipient: string }
  | { reason: "OPT_OUT"; partyId: string }
  | { reason: "LEAD_CLOSED"; leadId: string };

export const CRM_NO_REPLY_REMINDER_PORT = Symbol("crm.no-reply-reminder");

export interface CrmNoReplyReminderPort {
  lock(tenantId: string, tx: TransactionContext): Promise<void>;
  find(
    scope: CrmWorkspaceScope,
    leadId: string,
    tx: TransactionContext
  ): Promise<CrmNoReplyReminder | null>;
  save(reminder: CrmNoReplyReminder, tx: TransactionContext): Promise<void>;
  preserveCompletedScan(reminder: CrmNoReplyReminder, tx: TransactionContext): Promise<void>;
  completedScanRecipients(
    scope: CrmWorkspaceScope,
    activityIds: string[]
  ): Promise<Map<string, string>>;
  cancelPending(
    tenantId: string,
    cancellation: CrmNoReplyCancellation,
    tx: TransactionContext
  ): Promise<void>;
}
