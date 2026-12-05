import type { AccountingLedgerTransaction } from "../ports/accounting-ledger-transaction.port";
import type {
  AuditPort,
  ClockPort,
  IdGeneratorPort,
  LoggerPort,
  TransactionalIdempotencyPort,
} from "@corely/kernel";
import type {
  AccountingSettingsRepoPort,
  LedgerAccountRepoPort,
  JournalEntryRepoPort,
  AccountingPeriodRepoPort,
} from "../ports/accounting-repository.port";

export type BaseDeps = {
  logger: LoggerPort;
  settingsRepo: AccountingSettingsRepoPort;
  accountRepo: LedgerAccountRepoPort;
  entryRepo: JournalEntryRepoPort;
  periodRepo: AccountingPeriodRepoPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
};

export type LedgerCommandDeps = BaseDeps & {
  audit: AuditPort;
  ledgerTransaction: AccountingLedgerTransaction;
  commands: TransactionalIdempotencyPort;
};
