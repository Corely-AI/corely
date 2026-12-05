import type { TransactionContext } from "@corely/kernel";
import type { AccountingPeriodAggregate } from "../../domain/accounting-period.aggregate";
import type { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import type { LedgerAccountAggregate } from "../../domain/ledger-account.aggregate";

export const ACCOUNTING_SETUP_REPO_PORT = "accounting/setup-repository";

export interface AccountingSetupRepoPort {
  lockLedger(tenantId: string, tx: TransactionContext): Promise<void>;

  create(
    settings: AccountingSettingsAggregate,
    accounts: LedgerAccountAggregate[],
    periods: AccountingPeriodAggregate[],
    tx: TransactionContext
  ): Promise<boolean>;
}
