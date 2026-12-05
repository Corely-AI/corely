import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService, type PrismaTransactionClient } from "@corely/data";
import { ConflictError, type TransactionContext } from "@corely/kernel";
import type {
  AccountingSettingsRepoPort,
  LedgerAccountRepoPort,
  JournalEntryRepoPort,
  AccountingPeriodRepoPort,
} from "../../application/ports/accounting-repository.port";
import { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import { LedgerAccountAggregate } from "../../domain/ledger-account.aggregate";
import { JournalEntryAggregate } from "../../domain/journal-entry.aggregate";
import { AccountingPeriodAggregate } from "../../domain/accounting-period.aggregate";
import {
  accountingSettingsFromPrisma,
  accountingSettingsToPrisma,
  ledgerAccountFromPrisma,
  ledgerAccountToPrisma,
  journalEntryFromPrisma,
  journalEntryHeaderToPrisma,
  journalEntryToPrisma,
  accountingPeriodFromPrisma,
  accountingPeriodToPrisma,
} from "./mappers";
import {
  moneyAmountFromStorage,
  type AccountType,
  type EntryStatus,
  type SourceType,
} from "@corely/contracts";
import { AUTO_COGS_TAG } from "../../domain/stock-cost-tag";

@Injectable()
export class PrismaAccountingSettingsRepository implements AccountingSettingsRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async findByTenant(
    tenantId: string,
    tx?: TransactionContext
  ): Promise<AccountingSettingsAggregate | null> {
    const settings = await getPrismaClient(this.prisma, tx).accountingSettings.findUnique({
      where: { tenantId },
    });
    return settings ? accountingSettingsFromPrisma(settings) : null;
  }

  async save(settings: AccountingSettingsAggregate, tx?: TransactionContext): Promise<void> {
    const data = accountingSettingsToPrisma(settings);
    await getPrismaClient(this.prisma, tx).accountingSettings.upsert({
      where: { tenantId: settings.tenantId },
      create: data,
      update: data,
    });
  }
}

@Injectable()
export class PrismaLedgerAccountRepository implements LedgerAccountRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async findById(
    tenantId: string,
    accountId: string,
    tx?: TransactionContext
  ): Promise<LedgerAccountAggregate | null> {
    const account = await getPrismaClient(this.prisma, tx).ledgerAccount.findFirst({
      where: { id: accountId, tenantId },
    });
    return account ? ledgerAccountFromPrisma(account) : null;
  }

  async findByCode(
    tenantId: string,
    code: string,
    tx?: TransactionContext
  ): Promise<LedgerAccountAggregate | null> {
    const account = await getPrismaClient(this.prisma, tx).ledgerAccount.findUnique({
      where: { tenantId_code: { tenantId, code } },
    });
    return account ? ledgerAccountFromPrisma(account) : null;
  }

  async findBySystemKey(
    tenantId: string,
    systemKey: string,
    tx?: TransactionContext
  ): Promise<LedgerAccountAggregate | null> {
    const account = await getPrismaClient(this.prisma, tx).ledgerAccount.findFirst({
      where: { tenantId, systemAccountKey: systemKey },
    });
    return account ? ledgerAccountFromPrisma(account) : null;
  }

  async list(
    tenantId: string,
    filters: {
      type?: AccountType;
      isActive?: boolean;
      search?: string;
      limit?: number;
      cursor?: string;
    }
  ): Promise<{ accounts: LedgerAccountAggregate[]; nextCursor: string | null; total: number }> {
    const where: any = { tenantId };

    if (filters.type) {
      where.type = filters.type;
    }
    if (filters.isActive !== undefined) {
      where.isActive = filters.isActive;
    }
    if (filters.search) {
      where.OR = [
        { code: { contains: filters.search, mode: "insensitive" } },
        { name: { contains: filters.search, mode: "insensitive" } },
      ];
    }

    const limit = filters.limit || 100;
    const cursor = filters.cursor ? { id: filters.cursor } : undefined;

    const [accounts, total] = await Promise.all([
      this.prisma.ledgerAccount.findMany({
        where,
        take: limit + 1,
        cursor,
        skip: cursor ? 1 : 0,
        orderBy: { code: "asc" },
      }),
      this.prisma.ledgerAccount.count({ where }),
    ]);

    const hasMore = accounts.length > limit;
    const items = hasMore ? accounts.slice(0, limit) : accounts;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return {
      accounts: items.map(ledgerAccountFromPrisma),
      nextCursor,
      total,
    };
  }

  async save(account: LedgerAccountAggregate, tx?: TransactionContext): Promise<void> {
    const data = ledgerAccountToPrisma(account);
    await getPrismaClient(this.prisma, tx).ledgerAccount.upsert({
      where: { id: account.id },
      create: data,
      update: data,
    });
  }

  async saveMany(accounts: LedgerAccountAggregate[]): Promise<void> {
    await this.prisma.$transaction(
      accounts.map((account) => {
        const data = ledgerAccountToPrisma(account);
        return this.prisma.ledgerAccount.upsert({
          where: { id: account.id },
          create: data,
          update: data,
        });
      })
    );
  }
}

@Injectable()
export class PrismaJournalEntryRepository implements JournalEntryRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async findBySource(
    tenantId: string,
    sourceType: SourceType,
    sourceId: string,
    tx?: TransactionContext
  ): Promise<JournalEntryAggregate | null> {
    const entries = await getPrismaClient(this.prisma, tx).journalEntry.findMany({
      where: { tenantId, sourceType, sourceId, reversesEntryId: null },
      include: { lines: true },
      take: 2,
    });
    if (entries.length > 1) {
      throw new ConflictError("More than one journal entry is linked to this source.");
    }
    return entries[0] ? journalEntryFromPrisma(entries[0]) : null;
  }

  async hasInvoiceStockCost(
    tenantId: string,
    invoiceId: string,
    tx?: TransactionContext
  ): Promise<boolean> {
    const entry = await getPrismaClient(this.prisma, tx).journalEntry.findFirst({
      where: {
        tenantId,
        sourceType: "Invoice",
        sourceId: invoiceId,
        lines: { some: { tags: JSON.stringify([AUTO_COGS_TAG, `invoice:${invoiceId}`]) } },
      },
      select: { id: true },
    });
    return entry !== null;
  }

  async findById(
    tenantId: string,
    entryId: string,
    tx?: TransactionContext
  ): Promise<JournalEntryAggregate | null> {
    const entry = await getPrismaClient(this.prisma, tx).journalEntry.findFirst({
      where: { id: entryId, tenantId },
      include: { lines: true },
    });
    return entry ? journalEntryFromPrisma(entry) : null;
  }

  async list(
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
  ): Promise<{ entries: JournalEntryAggregate[]; nextCursor: string | null; total: number }> {
    const where: any = { tenantId };

    if (filters.status) {
      where.status = filters.status;
    }
    if (filters.fromDate) {
      where.postingDate = { ...where.postingDate, gte: new Date(filters.fromDate) };
    }
    if (filters.toDate) {
      where.postingDate = { ...where.postingDate, lte: new Date(filters.toDate) };
    }
    if (filters.accountId) {
      where.lines = {
        some: {
          ledgerAccountId: filters.accountId,
        },
      };
    }
    if (filters.search) {
      where.OR = [
        { memo: { contains: filters.search, mode: "insensitive" } },
        { entryNumber: { contains: filters.search, mode: "insensitive" } },
      ];
    }

    const limit = filters.limit || 50;
    const cursor = filters.cursor ? { id: filters.cursor } : undefined;

    const [entries, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where,
        include: { lines: true },
        take: limit + 1,
        cursor,
        skip: cursor ? 1 : 0,
        orderBy: { postingDate: "desc" },
      }),
      this.prisma.journalEntry.count({ where }),
    ]);

    const hasMore = entries.length > limit;
    const items = hasMore ? entries.slice(0, limit) : entries;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return {
      entries: items.map(journalEntryFromPrisma),
      nextCursor,
      total,
    };
  }

  async save(
    entry: JournalEntryAggregate,
    transaction?: TransactionContext,
    options?: { preserveDraftAmounts?: boolean }
  ): Promise<void> {
    const persist = async (tx: PrismaTransactionClient) => {
      const storedDraftLines =
        options?.preserveDraftAmounts && entry.status === "Draft"
          ? await tx.journalLine.findMany({
              where: {
                tenantId: entry.tenantId,
                journalEntryId: entry.id,
                journalEntry: { tenantId: entry.tenantId, status: "Draft" },
              },
            })
          : undefined;
      const { entry: entryData, lines: linesData } = journalEntryToPrisma(entry, storedDraftLines);
      // Upsert entry payload only; lines are replaced in a single pass below.
      await tx.journalEntry.upsert({
        where: { id: entry.id },
        create: entryData,
        update: entryData,
      });

      // Replace lines atomically to keep idempotent updates deterministic.
      await tx.journalLine.deleteMany({
        where: { journalEntryId: entry.id },
      });

      if (linesData.length > 0) {
        await tx.journalLine.createMany({
          data: linesData.map((l) => ({ ...l, tenantId: entry.tenantId })),
        });
      }
    };
    if (transaction) {
      await persist(getPrismaClient(this.prisma, transaction));
    } else {
      await this.prisma.$transaction(persist);
    }
  }

  async saveReversal(
    reversal: JournalEntryAggregate,
    transaction: TransactionContext
  ): Promise<void> {
    const tx = getPrismaClient(this.prisma, transaction);
    if (!reversal.reversesEntryId || reversal.status !== "Posted") {
      throw new ConflictError("A posted reversal must identify its original journal entry.");
    }
    const originalWhere = {
      id: reversal.reversesEntryId,
      tenantId: reversal.tenantId,
      status: "Posted" as const,
      reversedByEntryId: null,
    };
    const original = await tx.journalEntry.findFirst({
      where: originalWhere,
      include: { lines: true },
    });
    if (!original || original.lines.length !== reversal.lines.length) {
      throw new ConflictError("The original journal entry is unavailable for this reversal.");
    }
    const originalByReversalLine = new Map(
      original.lines.map((line) => [`${reversal.id}-line-${line.id}`, line])
    );
    const reversingLines = reversal.lines.map((line) => {
      const source = originalByReversalLine.get(line.id);
      if (
        !source ||
        source.tenantId !== reversal.tenantId ||
        line.ledgerAccountId !== source.ledgerAccountId ||
        line.direction !== (source.direction === "Debit" ? "Credit" : "Debit") ||
        line.currency !== source.currency ||
        line.amountCents !== moneyAmountFromStorage(source.amountMinor ?? source.amountCents)
      ) {
        throw new ConflictError("Reversal lines must exactly offset the original journal entry.");
      }
      originalByReversalLine.delete(line.id);
      return {
        ...source,
        id: line.id,
        direction: line.direction,
        journalEntryId: reversal.id,
      };
    });
    const claimed = await tx.journalEntry.updateMany({
      where: originalWhere,
      data: { status: "Reversed", reversedByEntryId: reversal.id },
    });
    if (claimed.count !== 1) {
      throw new ConflictError("The original journal entry already has a reversal.");
    }
    // Copy the original columns verbatim so an exact offset can be written while new wide amounts are paused.
    await tx.journalEntry.create({ data: journalEntryHeaderToPrisma(reversal) });
    await tx.journalLine.createMany({ data: reversingLines });
  }

  async delete(tenantId: string, entryId: string): Promise<void> {
    await this.prisma.journalEntry.deleteMany({
      where: { id: entryId, tenantId },
    });
  }
}

@Injectable()
export class PrismaAccountingPeriodRepository implements AccountingPeriodRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async findById(
    tenantId: string,
    periodId: string,
    tx?: TransactionContext
  ): Promise<AccountingPeriodAggregate | null> {
    const period = await getPrismaClient(this.prisma, tx).accountingPeriod.findFirst({
      where: { id: periodId, tenantId },
    });
    return period ? accountingPeriodFromPrisma(period) : null;
  }

  async list(tenantId: string): Promise<AccountingPeriodAggregate[]> {
    const periods = await this.prisma.accountingPeriod.findMany({
      where: { tenantId },
      orderBy: { startDate: "asc" },
    });
    return periods.map(accountingPeriodFromPrisma);
  }

  async findPeriodContainingDate(
    tenantId: string,
    date: string,
    tx?: TransactionContext
  ): Promise<AccountingPeriodAggregate | null> {
    const dateObj = new Date(date);
    const period = await getPrismaClient(this.prisma, tx).accountingPeriod.findFirst({
      where: {
        tenantId,
        startDate: { lte: dateObj },
        endDate: { gte: dateObj },
      },
    });
    return period ? accountingPeriodFromPrisma(period) : null;
  }

  async saveMany(periods: AccountingPeriodAggregate[]): Promise<void> {
    await this.prisma.$transaction(
      periods.map((period) => {
        const data = accountingPeriodToPrisma(period);
        return this.prisma.accountingPeriod.upsert({
          where: { id: period.id },
          create: data,
          update: data,
        });
      })
    );
  }

  async save(period: AccountingPeriodAggregate, tx?: TransactionContext): Promise<void> {
    const data = accountingPeriodToPrisma(period);
    await getPrismaClient(this.prisma, tx).accountingPeriod.upsert({
      where: { id: period.id },
      create: data,
      update: data,
    });
  }
}
