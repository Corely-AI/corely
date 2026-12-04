import type { CrmFollowUpRule } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export type CrmRuleScope = { tenantId: string; workspaceId: string };
export interface CrmFollowUpRulePort {
  get(scope: CrmRuleScope, tx?: TransactionContext): Promise<CrmFollowUpRule | null>;
  lock(scope: CrmRuleScope, tx: TransactionContext): Promise<void>;
  save(scope: CrmRuleScope, policy: CrmFollowUpRule, tx: TransactionContext): Promise<void>;
}
export const CRM_FOLLOW_UP_RULE_PORT = "crm/follow-up-rule";
