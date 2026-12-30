import type {
  FinanceRuleOutcome,
  FinanceRuleOwnerEvent,
  FinanceWorkspaceRules,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type FinanceRuleScope = { tenantId: string; workspaceId: string };
export type FinanceRuleActionReceipt = {
  outcome: FinanceRuleOutcome;
  input: FinanceRuleOwnerEvent;
};

export abstract class FinanceWorkspaceRuleStore {
  abstract read(scope: FinanceRuleScope, tx?: TransactionContext): Promise<FinanceWorkspaceRules>;
  abstract lock(scope: FinanceRuleScope, tx: TransactionContext): Promise<void>;
  abstract save(
    scope: FinanceRuleScope,
    value: FinanceWorkspaceRules,
    tx: TransactionContext
  ): Promise<void>;
  abstract receipt(
    scope: FinanceRuleScope,
    id: string,
    tx?: TransactionContext
  ): Promise<FinanceRuleActionReceipt | null>;
  abstract saveReceipt(
    scope: FinanceRuleScope,
    receipt: FinanceRuleActionReceipt,
    tx: TransactionContext
  ): Promise<void>;
  abstract outcomes(scope: FinanceRuleScope): Promise<FinanceRuleOutcome[]>;
}
