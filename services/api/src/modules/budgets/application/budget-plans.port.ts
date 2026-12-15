import type { BudgetPeriod, BudgetVersion } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export const BUDGET_PLANS = Symbol("BUDGET_PLANS");
export type BudgetScope = { tenantId: string; workspaceId: string };
export type BudgetReplay = { fingerprint: string; version: number };

export interface BudgetPlansPort {
  transaction<T>(
    scope: BudgetScope,
    month: string,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T>;
  list(scope: BudgetScope): Promise<BudgetPeriod[]>;
  history(scope: BudgetScope, month: string): Promise<BudgetVersion[]>;
  period(scope: BudgetScope, month: string, tx: TransactionContext): Promise<BudgetPeriod | null>;
  version(
    scope: BudgetScope,
    month: string,
    version: number,
    tx: TransactionContext
  ): Promise<BudgetVersion>;
  replay(
    scope: BudgetScope,
    month: string,
    key: string,
    tx: TransactionContext
  ): Promise<BudgetReplay | null>;
  save(
    scope: BudgetScope,
    version: BudgetVersion,
    period: BudgetPeriod,
    replay: BudgetReplay & { key: string },
    tx: TransactionContext
  ): Promise<void>;
}
