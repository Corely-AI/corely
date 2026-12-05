import type { LedgerAccountAggregate } from "../../domain/ledger-account.aggregate";
import type { JournalEntryAggregate } from "../../domain/journal-entry.aggregate";
import type { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import type { AccountingPeriodAggregate } from "../../domain/accounting-period.aggregate";
import type { AccountType, EntryStatus, SourceType } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

// Repository ports for Accounting aggregates

export interface AccountingSettingsRepoPort {
  findByTenant(
    tenantId: string,
    tx?: TransactionContext
  ): Promise<AccountingSettingsAggregate | null>;
  save(settings: AccountingSettingsAggregate, tx?: TransactionContext): Promise<void>;
}

export interface LedgerAccountRepoPort {
  findById(
    tenantId: string,
    accountId: string,
    tx?: TransactionContext
  ): Promise<LedgerAccountAggregate | null>;
  findByCode(
    tenantId: string,
    code: string,
    tx?: TransactionContext
  ): Promise<LedgerAccountAggregate | null>;
  findBySystemKey(
    tenantId: string,
    systemKey: string,
    tx?: TransactionContext
  ): Promise<LedgerAccountAggregate | null>;
  list(
    tenantId: string,
    filters: {
      type?: AccountType;
      isActive?: boolean;
      search?: string;
      limit?: number;
      cursor?: string;
    }
  ): Promise<{ accounts: LedgerAccountAggregate[]; nextCursor: string | null; total: number }>;
  save(account: LedgerAccountAggregate, tx?: TransactionContext): Promise<void>;
  saveMany(accounts: LedgerAccountAggregate[]): Promise<void>;
}

export interface JournalEntryRepoPort {
  findById(
    tenantId: string,
    entryId: string,
    tx?: TransactionContext
  ): Promise<JournalEntryAggregate | null>;
  hasInvoiceStockCost(
    tenantId: string,
    invoiceId: string,
    tx?: TransactionContext
  ): Promise<boolean>;
  findBySource(
    tenantId: string,
    sourceType: SourceType,
    sourceId: string,
    tx?: TransactionContext
  ): Promise<JournalEntryAggregate | null>;
  list(
    tenantId: string,
    filters: {
      status?: EntryStatus;
      fromDate?: string;
      toDate?: string;
      accountId?: string;
      search?: string;
      limit?: number;
      cursor?: string;
    }
  ): Promise<{ entries: JournalEntryAggregate[]; nextCursor: string | null; total: number }>;
  save(
    entry: JournalEntryAggregate,
    tx?: TransactionContext,
    options?: { preserveDraftAmounts?: boolean }
  ): Promise<void>;
  saveReversal(entry: JournalEntryAggregate, tx: TransactionContext): Promise<void>;
  delete(tenantId: string, entryId: string): Promise<void>;
}

export interface AccountingPeriodRepoPort {
  findById(
    tenantId: string,
    periodId: string,
    tx?: TransactionContext
  ): Promise<AccountingPeriodAggregate | null>;
  list(tenantId: string): Promise<AccountingPeriodAggregate[]>;
  findPeriodContainingDate(
    tenantId: string,
    date: string,
    tx?: TransactionContext
  ): Promise<AccountingPeriodAggregate | null>;
  saveMany(periods: AccountingPeriodAggregate[]): Promise<void>;
  save(period: AccountingPeriodAggregate, tx?: TransactionContext): Promise<void>;
}

export const ACCOUNTING_SETTINGS_REPO_PORT = "accounting/settings-repository";
export const LEDGER_ACCOUNT_REPO_PORT = "accounting/ledger-account-repository";
export const JOURNAL_ENTRY_REPO_PORT = "accounting/journal-entry-repository";
export const ACCOUNTING_PERIOD_REPO_PORT = "accounting/period-repository";
