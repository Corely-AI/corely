import type { Provider } from "@nestjs/common";
import type { LoggerPort } from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import {
  ACCOUNTING_REPORT_QUERY_PORT,
  type AccountingReportQueryPort,
} from "./application/ports/accounting-report-query.port";
import {
  ACCOUNTING_SETTINGS_REPO_PORT,
  LEDGER_ACCOUNT_REPO_PORT,
  type AccountingSettingsRepoPort,
  type LedgerAccountRepoPort,
} from "./application/ports/accounting-repository.port";
import { GetBalanceSheetUseCase } from "./application/use-cases/get-balance-sheet.usecase";
import { GetGeneralLedgerUseCase } from "./application/use-cases/get-general-ledger.usecase";
import { GetProfitLossUseCase } from "./application/use-cases/get-profit-loss.usecase";
import { GetTrialBalanceUseCase } from "./application/use-cases/get-trial-balance.usecase";

export const accountingReportProviders: Provider[] = [
  {
    provide: GetTrialBalanceUseCase,
    useFactory: (
      logger: LoggerPort,
      settingsRepo: AccountingSettingsRepoPort,
      accountRepo: LedgerAccountRepoPort,
      reportQuery: AccountingReportQueryPort
    ) =>
      new GetTrialBalanceUseCase({
        logger,
        settingsRepo,
        accountRepo,
        reportQuery,
      }),
    inject: [
      NestLoggerAdapter,
      ACCOUNTING_SETTINGS_REPO_PORT,
      LEDGER_ACCOUNT_REPO_PORT,
      ACCOUNTING_REPORT_QUERY_PORT,
    ],
  },
  {
    provide: GetGeneralLedgerUseCase,
    useFactory: (
      logger: LoggerPort,
      settingsRepo: AccountingSettingsRepoPort,
      accountRepo: LedgerAccountRepoPort,
      reportQuery: AccountingReportQueryPort
    ) =>
      new GetGeneralLedgerUseCase({
        logger,
        settingsRepo,
        accountRepo,
        reportQuery,
      }),
    inject: [
      NestLoggerAdapter,
      ACCOUNTING_SETTINGS_REPO_PORT,
      LEDGER_ACCOUNT_REPO_PORT,
      ACCOUNTING_REPORT_QUERY_PORT,
    ],
  },
  {
    provide: GetProfitLossUseCase,
    useFactory: (
      logger: LoggerPort,
      settingsRepo: AccountingSettingsRepoPort,
      accountRepo: LedgerAccountRepoPort,
      reportQuery: AccountingReportQueryPort
    ) =>
      new GetProfitLossUseCase({
        logger,
        settingsRepo,
        accountRepo,
        reportQuery,
      }),
    inject: [
      NestLoggerAdapter,
      ACCOUNTING_SETTINGS_REPO_PORT,
      LEDGER_ACCOUNT_REPO_PORT,
      ACCOUNTING_REPORT_QUERY_PORT,
    ],
  },
  {
    provide: GetBalanceSheetUseCase,
    useFactory: (
      logger: LoggerPort,
      settingsRepo: AccountingSettingsRepoPort,
      accountRepo: LedgerAccountRepoPort,
      reportQuery: AccountingReportQueryPort
    ) =>
      new GetBalanceSheetUseCase({
        logger,
        settingsRepo,
        accountRepo,
        reportQuery,
      }),
    inject: [
      NestLoggerAdapter,
      ACCOUNTING_SETTINGS_REPO_PORT,
      LEDGER_ACCOUNT_REPO_PORT,
      ACCOUNTING_REPORT_QUERY_PORT,
    ],
  },
];
