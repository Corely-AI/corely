import type { TransactionContext } from "@corely/kernel";

export const ACCOUNTING_LEDGER_TRANSACTION = "accounting/ledger-transaction";

export interface AccountingLedgerTransaction {
  withLedger<T>(
    tenantId: string,
    task: (tx: TransactionContext) => Promise<T>,
    transaction?: TransactionContext
  ): Promise<T>;
}
