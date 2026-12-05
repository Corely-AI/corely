import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import { ConflictError, type TransactionContext } from "@corely/kernel";
import type { AccountingSetupRepoPort } from "../../application/ports/accounting-setup-repository.port";
import type { AccountingPeriodAggregate } from "../../domain/accounting-period.aggregate";
import type { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import type { LedgerAccountAggregate } from "../../domain/ledger-account.aggregate";
import {
  accountingPeriodToPrisma,
  accountingSettingsToPrisma,
  ledgerAccountToPrisma,
} from "./mappers";

@Injectable()
export class PrismaAccountingSetupRepository implements AccountingSetupRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async lockLedger(tenantId: string, tx: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`accounting-ledger-configuration:${tenantId}`}, 0))::text`;
  }

  async create(
    settings: AccountingSettingsAggregate,
    accounts: LedgerAccountAggregate[],
    periods: AccountingPeriodAggregate[],
    tx: TransactionContext
  ): Promise<boolean> {
    await this.lockLedger(settings.tenantId, tx);
    const client = getPrismaClient(this.prisma, tx);
    const { createdAt, updatedAt } = settings.toProps();
    const timestamps = { createdAt, updatedAt };
    const inserted = await client.accountingSettings.createMany({
      data: [{ ...accountingSettingsToPrisma(settings), ...timestamps }],
      skipDuplicates: true,
    });
    if (!inserted.count) {
      return false;
    }

    if (settings.reportingProfile) {
      const where = { tenantId: settings.tenantId };
      const [accountCount, periodCount, entryCount] = await Promise.all([
        client.ledgerAccount.count({ where }),
        client.accountingPeriod.count({ where }),
        client.journalEntry.count({ where }),
      ]);
      if (accountCount || periodCount || entryCount) {
        throw new ConflictError("The Vietnamese pilot requires a fresh ledger.");
      }
    }

    await client.ledgerAccount.createMany({
      data: accounts.map((account) => ({ ...ledgerAccountToPrisma(account), ...timestamps })),
    });
    await client.accountingPeriod.createMany({
      data: periods.map((period) => ({ ...accountingPeriodToPrisma(period), ...timestamps })),
    });
    return true;
  }
}
