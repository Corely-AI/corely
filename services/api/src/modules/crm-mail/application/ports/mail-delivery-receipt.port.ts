import type { CrmMailDeliveryReceipt } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export interface MailDeliveryOwner {
  tenantId: string;
  workspaceId: string;
  mailboxId: string;
  userId: string;
}
export type StoredMailDeliveryReceipt = Required<Omit<CrmMailDeliveryReceipt, "canRetry">> & {
  outreach?: { leadId?: string; dealId?: string; partyId?: string; contactLead?: boolean };
  renderedTextVersion?: "v1";
  fingerprint: string;
  policyVersion: number;
  leaseId: string | null;
  leaseUntil: string | null;
  providerThreadId?: string;
  providerMessageId: string | null;
};
export interface MailDeliveryReceiptPort {
  get(
    owner: MailDeliveryOwner,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredMailDeliveryReceipt | null>;
  lock(owner: MailDeliveryOwner, id: string, tx: TransactionContext): Promise<void>;
  save(
    owner: MailDeliveryOwner,
    receipt: StoredMailDeliveryReceipt,
    tx: TransactionContext
  ): Promise<void>;
}
export const MAIL_DELIVERY_RECEIPT_PORT = "crm-mail/delivery-receipt";
