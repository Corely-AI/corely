import type { Provider } from "@nestjs/common";
import {
  AUDIT_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type TransactionalIdempotencyPort,
} from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import {
  ACCOUNTING_LEDGER_TRANSACTION,
  type AccountingLedgerTransaction,
} from "./application/ports/accounting-ledger-transaction.port";
import {
  ACCOUNTING_PERIOD_REPO_PORT,
  ACCOUNTING_SETTINGS_REPO_PORT,
  JOURNAL_ENTRY_REPO_PORT,
  LEDGER_ACCOUNT_REPO_PORT,
  type AccountingPeriodRepoPort,
  type AccountingSettingsRepoPort,
  type JournalEntryRepoPort,
  type LedgerAccountRepoPort,
} from "./application/ports/accounting-repository.port";
import { ClosePeriodUseCase } from "./application/use-cases/close-period.usecase";
import { CreateJournalEntryUseCase } from "./application/use-cases/create-journal-entry.usecase";
import { PostJournalEntryUseCase } from "./application/use-cases/post-journal-entry.usecase";
import { ReopenPeriodUseCase } from "./application/use-cases/reopen-period.usecase";
import { ReverseJournalEntryUseCase } from "./application/use-cases/reverse-journal-entry.usecase";
import { UpdateAccountingSettingsUseCase } from "./application/use-cases/update-accounting-settings.usecase";
import { UpdateJournalEntryUseCase } from "./application/use-cases/update-journal-entry.usecase";

export const accountingLedgerCommandProviders: Provider[] = [
  CreateJournalEntryUseCase,
  UpdateJournalEntryUseCase,
  PostJournalEntryUseCase,
  ReverseJournalEntryUseCase,
  ClosePeriodUseCase,
  ReopenPeriodUseCase,
  UpdateAccountingSettingsUseCase,
].map((Command) => ({
  provide: Command,
  inject: [
    NestLoggerAdapter,
    ACCOUNTING_SETTINGS_REPO_PORT,
    LEDGER_ACCOUNT_REPO_PORT,
    JOURNAL_ENTRY_REPO_PORT,
    ACCOUNTING_PERIOD_REPO_PORT,
    ID_GENERATOR_TOKEN,
    CLOCK_PORT_TOKEN,
    ACCOUNTING_LEDGER_TRANSACTION,
    AUDIT_PORT,
    TRANSACTIONAL_IDEMPOTENCY_PORT,
  ],
  useFactory: (
    logger: LoggerPort,
    settingsRepo: AccountingSettingsRepoPort,
    accountRepo: LedgerAccountRepoPort,
    entryRepo: JournalEntryRepoPort,
    periodRepo: AccountingPeriodRepoPort,
    idGenerator: IdGeneratorPort,
    clock: ClockPort,
    ledgerTransaction: AccountingLedgerTransaction,
    audit: AuditPort,
    commands: TransactionalIdempotencyPort
  ) =>
    new Command({
      logger,
      settingsRepo,
      accountRepo,
      entryRepo,
      periodRepo,
      idGenerator,
      clock,
      ledgerTransaction,
      audit,
      commands,
    }),
}));
