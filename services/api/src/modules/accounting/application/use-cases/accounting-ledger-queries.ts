import { Inject, Injectable } from "@nestjs/common";
import { NotFoundError } from "@corely/kernel";
import { mapEntryToDto, mapPeriodToDto, mapSettingsToDto } from "../mappers/accounting.mapper";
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
    return { entry: await mapEntryToDto(entry, this.accounts, tenantId) };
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
