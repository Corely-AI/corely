import { Inject, Injectable } from "@nestjs/common";
import type { AccountType, SourceType } from "@corely/contracts";
import { NotFoundError, ValidationError, type TransactionContext } from "@corely/kernel";
import {
  mapAccountToDto,
  mapEntryToDto,
  mapPeriodToDto,
  mapSettingsToDto,
} from "../mappers/accounting.mapper";
import {
  ACCOUNTING_PERIOD_REPO_PORT,
  ACCOUNTING_SETTINGS_REPO_PORT,
  JOURNAL_ENTRY_REPO_PORT,
  LEDGER_ACCOUNT_REPO_PORT,
  type AccountingPeriodRepoPort,
  type AccountingSettingsRepoPort,
  type JournalEntryRepoPort,
  type LedgerAccountRepoPort,
} from "../ports/accounting-repository.port";
import { isRequestCashPosting, managedLedgerSource } from "./managed-ledger-source";

@Injectable()
export class AccountingLedgerQueries {
  constructor(
    @Inject(JOURNAL_ENTRY_REPO_PORT)
    private readonly entries: JournalEntryRepoPort,
    @Inject(LEDGER_ACCOUNT_REPO_PORT)
    private readonly accounts: LedgerAccountRepoPort,
    @Inject(ACCOUNTING_PERIOD_REPO_PORT)
    private readonly periods: AccountingPeriodRepoPort,
    @Inject(ACCOUNTING_SETTINGS_REPO_PORT)
    private readonly settings: AccountingSettingsRepoPort
  ) {}

  async getEntry(tenantId: string, entryId: string) {
    const entry = await this.entries.findById(tenantId, entryId);
    if (!entry) {
      throw new NotFoundError("Journal entry not found");
    }
    const managedBySource =
      isRequestCashPosting(entry) ||
      (managedLedgerSource(entry.sourceType)
        ? Boolean((await this.settings.findByTenant(tenantId))?.reportingProfile)
        : undefined);
    return { entry: { ...(await mapEntryToDto(entry, this.accounts, tenantId)), managedBySource } };
  }

  async findSourceEntry(
    tenantId: string,
    sourceType: SourceType,
    sourceId: string,
    tx?: TransactionContext
  ) {
    const entry = await this.entries.findBySource(tenantId, sourceType, sourceId, tx);
    if (!entry) {
      return null;
    }
    const reversal = entry.reversedByEntryId
      ? await this.entries.findById(tenantId, entry.reversedByEntryId, tx)
      : null;
    return {
      id: entry.id,
      entryNumber: entry.entryNumber,
      postingDate: entry.postingDate,
      status: entry.status,
      reversedByEntryId: entry.reversedByEntryId,
      reversal: reversal && {
        id: reversal.id,
        entryNumber: reversal.entryNumber,
        postingDate: reversal.postingDate,
      },
    };
  }

  async findAccountByCode(tenantId: string, code: string, tx?: TransactionContext) {
    const account = await this.accounts.findByCode(tenantId, code, tx);
    return account ? mapAccountToDto(account) : null;
  }

  async requireSystemAccountId(
    tenantId: string,
    systemKey: string,
    expectedType: AccountType,
    tx?: TransactionContext
  ) {
    const account = await this.accounts.findBySystemKey(tenantId, systemKey, tx);
    if (!account?.isActive || account.type !== expectedType) {
      throw new ValidationError(`The active ${systemKey} system account is required.`);
    }
    return account.id;
  }

  async listPeriods(tenantId: string) {
    const periods = await this.periods.list(tenantId);
    return { periods: periods.map(mapPeriodToDto) };
  }

  async getSettings(tenantId: string) {
    const settings = await this.settings.findByTenant(tenantId);
    if (!settings) {
      throw new NotFoundError("Accounting settings not found");
    }
    return { settings: mapSettingsToDto(settings) };
  }
}
