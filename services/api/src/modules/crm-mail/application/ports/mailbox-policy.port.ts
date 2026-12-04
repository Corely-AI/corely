import type { TransactionContext } from "@corely/kernel";
import type { CrmMailboxPolicy } from "@corely/contracts";
export interface MailboxPolicyOwner {
  tenantId: string;
  workspaceId: string;
  mailboxId: string;
}
export type StoredMailboxPolicy = CrmMailboxPolicy & { credentialBinding: string };
export interface MailboxPolicyPort {
  get(owner: MailboxPolicyOwner, tx?: TransactionContext): Promise<StoredMailboxPolicy | null>;
  lock(owner: MailboxPolicyOwner, tx: TransactionContext): Promise<void>;
  save(
    owner: MailboxPolicyOwner,
    policy: StoredMailboxPolicy,
    tx: TransactionContext
  ): Promise<void>;
}
export const MAILBOX_POLICY_PORT = "crm-mail/mailbox-policy";
