import { Module, type Provider } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { PlatformModule } from "../platform/platform.module";
import { WorkspacesModule } from "../workspaces/workspaces.module";
import { PartyModule } from "../party";
import { DataModule } from "@corely/data";
import { AUDIT_PORT, UNIT_OF_WORK } from "@corely/kernel";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { accountingReportProviders } from "./accounting-report.providers";
import { accountingLedgerCommandProviders } from "./accounting-ledger-command.providers";
import { ACCOUNTING_LEDGER_TRANSACTION } from "./application/ports/accounting-ledger-transaction.port";
import { AccountingLedgerQueries } from "./application/use-cases/accounting-ledger-queries";

// Infrastructure
import {
  PrismaAccountingSettingsRepository,
  PrismaLedgerAccountRepository,
  PrismaJournalEntryRepository,
  PrismaAccountingPeriodRepository,
} from "./infrastructure/adapters/prisma-accounting-repository.adapter";
import { PrismaAccountingSetupRepository } from "./infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import { PrismaAccountingReportQueryAdapter } from "./infrastructure/adapters/prisma-accounting-report-query.adapter";
import { PrismaAccountingLedgerTransaction } from "./infrastructure/adapters/prisma-accounting-ledger-transaction";

// Ports
import {
  ACCOUNTING_SETTINGS_REPO_PORT,
  LEDGER_ACCOUNT_REPO_PORT,
  JOURNAL_ENTRY_REPO_PORT,
  ACCOUNTING_PERIOD_REPO_PORT,
} from "./application/ports/accounting-repository.port";
import { ACCOUNTING_SETUP_REPO_PORT } from "./application/ports/accounting-setup-repository.port";
import { ACCOUNTING_REPORT_QUERY_PORT } from "./application/ports/accounting-report-query.port";

// Use Cases
import { SetupAccountingUseCase } from "./application/use-cases/setup-accounting.usecase";
import { GetSetupStatusUseCase } from "./application/use-cases/get-setup-status.usecase";
import { CreateLedgerAccountUseCase } from "./application/use-cases/create-ledger-account.usecase";
import { UpdateLedgerAccountUseCase } from "./application/use-cases/update-ledger-account.usecase";
import { ListLedgerAccountsUseCase } from "./application/use-cases/list-ledger-accounts.usecase";
import { CreateJournalEntryUseCase } from "./application/use-cases/create-journal-entry.usecase";
import { UpdateJournalEntryUseCase } from "./application/use-cases/update-journal-entry.usecase";
import { PostJournalEntryUseCase } from "./application/use-cases/post-journal-entry.usecase";
import { ReverseJournalEntryUseCase } from "./application/use-cases/reverse-journal-entry.usecase";
import type { LedgerConfigurationDeps } from "./application/use-cases/ledger-configuration";
import { ListJournalEntriesUseCase } from "./application/use-cases/list-journal-entries.usecase";
import { ClosePeriodUseCase } from "./application/use-cases/close-period.usecase";
import { ReopenPeriodUseCase } from "./application/use-cases/reopen-period.usecase";
import { UpdateAccountingSettingsUseCase } from "./application/use-cases/update-accounting-settings.usecase";
import { GetTrialBalanceUseCase } from "./application/use-cases/get-trial-balance.usecase";
import { GetGeneralLedgerUseCase } from "./application/use-cases/get-general-ledger.usecase";
import { GetProfitLossUseCase } from "./application/use-cases/get-profit-loss.usecase";
import { GetBalanceSheetUseCase } from "./application/use-cases/get-balance-sheet.usecase";

// Application Service
import { AccountingApplication } from "./application/accounting.application";
import { CashBookkeepingLedger } from "./application/services/cash-bookkeeping-ledger";
import { CogsPostingService } from "./application/services/cogs-posting.service";
import { OpeningBalancesService } from "./application/services/opening-balances.service";

// Controllers
import { AccountingController } from "./adapters/http/accounting.controller";
import { VietnamesePeriodReportController } from "./adapters/http/vietnamese-period-report.controller";
import { VIETNAMESE_PERIOD_REPORT_SOURCE } from "./application/ports/vietnamese-period-report-source.port";
import { VietnamesePeriodReportService } from "./application/services/vietnamese-period-report.service";
import { PrismaVietnamesePeriodReportSource } from "./infrastructure/adapters/prisma-vietnamese-period-report-source";
import { AccountingAccessGuard } from "./adapters/http/accounting-access.guard";

import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";

type SetupDeps = ConstructorParameters<typeof SetupAccountingUseCase>[0];

const ledgerConfigurationProviders: Provider[] = [
  CreateLedgerAccountUseCase,
  UpdateLedgerAccountUseCase,
].map((UseCase) => ({
  provide: UseCase,
  useFactory: (
    logger: LedgerConfigurationDeps["logger"],
    settingsRepo: LedgerConfigurationDeps["settingsRepo"],
    accountRepo: LedgerConfigurationDeps["accountRepo"],
    idGenerator: LedgerConfigurationDeps["idGenerator"],
    clock: LedgerConfigurationDeps["clock"],
    setupRepo: LedgerConfigurationDeps["setupRepo"],
    uow: LedgerConfigurationDeps["uow"]
  ) => new UseCase({ logger, settingsRepo, accountRepo, idGenerator, clock, setupRepo, uow }),
  inject: [
    NestLoggerAdapter,
    ACCOUNTING_SETTINGS_REPO_PORT,
    LEDGER_ACCOUNT_REPO_PORT,
    ID_GENERATOR_TOKEN,
    CLOCK_PORT_TOKEN,
    ACCOUNTING_SETUP_REPO_PORT,
    UNIT_OF_WORK,
  ],
}));

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    WorkspacesModule,
    PartyModule,
  ],
  controllers: [AccountingController, VietnamesePeriodReportController],
  providers: [
    CashBookkeepingLedger,
    VietnamesePeriodReportService,
    { provide: VIETNAMESE_PERIOD_REPORT_SOURCE, useClass: PrismaVietnamesePeriodReportSource },
    AccountingAccessGuard,
    OpeningBalancesService,
    { provide: ACCOUNTING_LEDGER_TRANSACTION, useClass: PrismaAccountingLedgerTransaction },
    AccountingLedgerQueries,
    ...accountingLedgerCommandProviders,
    // Infrastructure - Logging
    NestLoggerAdapter,
    { provide: "LoggerPort", useExisting: NestLoggerAdapter },

    // Infrastructure - Repositories
    PrismaAccountingSettingsRepository,
    PrismaLedgerAccountRepository,
    PrismaJournalEntryRepository,
    PrismaAccountingPeriodRepository,
    PrismaAccountingReportQueryAdapter,
    PrismaAccountingSetupRepository,

    // Ports
    { provide: ACCOUNTING_SETTINGS_REPO_PORT, useExisting: PrismaAccountingSettingsRepository },
    { provide: LEDGER_ACCOUNT_REPO_PORT, useExisting: PrismaLedgerAccountRepository },
    { provide: JOURNAL_ENTRY_REPO_PORT, useExisting: PrismaJournalEntryRepository },
    { provide: ACCOUNTING_PERIOD_REPO_PORT, useExisting: PrismaAccountingPeriodRepository },
    { provide: ACCOUNTING_REPORT_QUERY_PORT, useExisting: PrismaAccountingReportQueryAdapter },
    { provide: ACCOUNTING_SETUP_REPO_PORT, useExisting: PrismaAccountingSetupRepository },

    // Use Cases - Setup
    {
      provide: GetSetupStatusUseCase,
      useFactory: (logger, settingsRepo) =>
        new GetSetupStatusUseCase({
          logger,
          settingsRepo,
          accountRepo: null as any,
          entryRepo: null as any,
          periodRepo: null as any,
          idGenerator: null as any,
          clock: null as any,
        }),
      inject: [NestLoggerAdapter, ACCOUNTING_SETTINGS_REPO_PORT],
    },
    {
      provide: SetupAccountingUseCase,
      useFactory: (
        logger: SetupDeps["logger"],
        settingsRepo: SetupDeps["settingsRepo"],
        accountRepo: SetupDeps["accountRepo"],
        periodRepo: SetupDeps["periodRepo"],
        setupRepo: SetupDeps["setupRepo"],
        uow: SetupDeps["uow"],
        audit: SetupDeps["audit"],
        idGenerator: SetupDeps["idGenerator"],
        clock: SetupDeps["clock"]
      ) =>
        new SetupAccountingUseCase({
          logger,
          settingsRepo,
          accountRepo,
          periodRepo,
          setupRepo,
          uow,
          audit,
          idGenerator,
          clock,
        }),
      inject: [
        NestLoggerAdapter,
        ACCOUNTING_SETTINGS_REPO_PORT,
        LEDGER_ACCOUNT_REPO_PORT,
        ACCOUNTING_PERIOD_REPO_PORT,
        ACCOUNTING_SETUP_REPO_PORT,
        UNIT_OF_WORK,
        AUDIT_PORT,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },

    // Use Cases - Accounts
    ...ledgerConfigurationProviders,
    {
      provide: ListLedgerAccountsUseCase,
      useFactory: (logger, settingsRepo, accountRepo, entryRepo, periodRepo, idGenerator, clock) =>
        new ListLedgerAccountsUseCase({
          logger,
          settingsRepo,
          accountRepo,
          entryRepo,
          periodRepo,
          idGenerator,
          clock,
        }),
      inject: [
        NestLoggerAdapter,
        ACCOUNTING_SETTINGS_REPO_PORT,
        LEDGER_ACCOUNT_REPO_PORT,
        JOURNAL_ENTRY_REPO_PORT,
        ACCOUNTING_PERIOD_REPO_PORT,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },

    // Use Cases - Journal Entries
    {
      provide: ListJournalEntriesUseCase,
      useFactory: (logger, settingsRepo, accountRepo, entryRepo, periodRepo, idGenerator, clock) =>
        new ListJournalEntriesUseCase({
          logger,
          settingsRepo,
          accountRepo,
          entryRepo,
          periodRepo,
          idGenerator,
          clock,
        }),
      inject: [
        NestLoggerAdapter,
        ACCOUNTING_SETTINGS_REPO_PORT,
        LEDGER_ACCOUNT_REPO_PORT,
        JOURNAL_ENTRY_REPO_PORT,
        ACCOUNTING_PERIOD_REPO_PORT,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
      ],
    },

    ...accountingReportProviders,

    // Application Service Facade
    {
      provide: AccountingApplication,
      useFactory: (
        getSetupStatus,
        setupAccounting,
        createAccount,
        updateAccount,
        listAccounts,
        createEntry,
        updateEntry,
        postEntry,
        reverseEntry,
        listEntries,
        getTrialBalance,
        getGeneralLedger,
        getProfitLoss,
        getBalanceSheet,
        closePeriod,
        reopenPeriod,
        updateSettings
      ) =>
        new AccountingApplication(
          getSetupStatus,
          setupAccounting,
          createAccount,
          updateAccount,
          listAccounts,
          createEntry,
          updateEntry,
          postEntry,
          reverseEntry,
          listEntries,
          getTrialBalance,
          getGeneralLedger,
          getProfitLoss,
          getBalanceSheet,
          closePeriod,
          reopenPeriod,
          updateSettings
        ),
      inject: [
        GetSetupStatusUseCase,
        SetupAccountingUseCase,
        CreateLedgerAccountUseCase,
        UpdateLedgerAccountUseCase,
        ListLedgerAccountsUseCase,
        CreateJournalEntryUseCase,
        UpdateJournalEntryUseCase,
        PostJournalEntryUseCase,
        ReverseJournalEntryUseCase,
        ListJournalEntriesUseCase,
        GetTrialBalanceUseCase,
        GetGeneralLedgerUseCase,
        GetProfitLossUseCase,
        GetBalanceSheetUseCase,
        ClosePeriodUseCase,
        ReopenPeriodUseCase,
        UpdateAccountingSettingsUseCase,
      ],
    },

    // COGS Posting Service
    CogsPostingService,
  ],
  exports: [
    AccountingApplication,
    AccountingLedgerQueries,
    CashBookkeepingLedger,
    CogsPostingService,
  ],
})
export class AccountingModule {}
