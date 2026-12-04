import { randomUUID } from "node:crypto";
import { PrismaAuditAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { FixedClock, NoopLogger, unwrap } from "@corely/kernel";
import { CreateJournalEntryInputSchema } from "@corely/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CreateJournalEntryUseCase } from "../application/use-cases/create-journal-entry.usecase";
import { GetGeneralLedgerUseCase } from "../application/use-cases/get-general-ledger.usecase";
import { GetTrialBalanceUseCase } from "../application/use-cases/get-trial-balance.usecase";
import { PostJournalEntryUseCase } from "../application/use-cases/post-journal-entry.usecase";
import { SetupAccountingUseCase } from "../application/use-cases/setup-accounting.usecase";
import { PrismaAccountingLedgerTransaction } from "../infrastructure/adapters/prisma-accounting-ledger-transaction";
import { PrismaAccountingSetupRepository } from "../infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import { PrismaAccountingReportQueryAdapter } from "../infrastructure/adapters/prisma-accounting-report-query.adapter";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../infrastructure/adapters/prisma-accounting-repository.adapter";

const url = process.env.ACCOUNTING_TEST_DATABASE_URL;
const enabled =
  !!url && /^postgres(?:ql)?:\/\/[^/]+\/corely_accounting_test_[a-z0-9_]+(?:\?.*)?$/.test(url);

describe.skipIf(!enabled)("journal amounts in PostgreSQL", () => {
  let prisma: PrismaService;
  const tenantIds: string[] = [];

  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    prisma = new PrismaService();
  });

  afterAll(async () => {
    try {
      await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await prisma.journalEntry.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await prisma.ledgerAccount.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await prisma.accountingPeriod.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await prisma.accountingSettings.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await prisma.onModuleDestroy();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { currency: "VND", amounts: [12_345, 2_500_000_001] },
    { currency: "EUR", amounts: [12_345] },
  ])("round-trips $currency through journals and report queries", async ({ currency, amounts }) => {
    const tenantId = randomUUID();
    tenantIds.push(tenantId);
    const ctx = { tenantId, userId: "fixture-accountant" };
    const logger = new NoopLogger();
    const clock = new FixedClock(new Date("2026-12-01T10:00:00.000Z"));
    const deps = {
      logger,
      uow: new PrismaUnitOfWork(prisma),
      setupRepo: new PrismaAccountingSetupRepository(prisma),
      clock,
      audit: new PrismaAuditAdapter(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(
        prisma,
        new PrismaUnitOfWork(prisma)
      ),
      idGenerator: { newId: randomUUID },
      settingsRepo: new PrismaAccountingSettingsRepository(prisma),
      entryRepo: new PrismaJournalEntryRepository(prisma),
      accountRepo: new PrismaLedgerAccountRepository(prisma),
      periodRepo: new PrismaAccountingPeriodRepository(prisma),
      reportQuery: new PrismaAccountingReportQueryAdapter(prisma),
    };

    const { accounts } = unwrap(
      await new SetupAccountingUseCase(deps).execute(
        {
          baseCurrency: currency,
          fiscalYearStartMonthDay: "01-01",
          periodLockingEnabled: true,
          entryNumberPrefix: tenantId,
          template: "minimal",
        },
        ctx
      )
    );
    const debit = accounts.find((account) => account.type === "Asset");
    const credit = accounts.find((account) => account.type === "Income");
    if (!debit || !credit) {
      throw new Error("The fixture requires an asset and income account.");
    }

    const create = new CreateJournalEntryUseCase(deps);
    const post = new PostJournalEntryUseCase(deps);
    for (const amountCents of amounts) {
      const { entry } = unwrap(
        await create.execute(
          CreateJournalEntryInputSchema.parse({
            postingDate: "2026-12-01",
            memo: "Fixture journal",
            lines: [
              { ledgerAccountId: debit.id, direction: "Debit", amountCents, currency },
              { ledgerAccountId: credit.id, direction: "Credit", amountCents, currency },
            ],
          }),
          ctx
        )
      );
      const posted = unwrap(await post.execute({ entryId: entry.id }, ctx)).entry;
      expect(posted.status).toBe("Posted");
      expect(posted.lines.map((line) => line.amountCents)).toEqual([amountCents, amountCents]);
      const stored = await deps.entryRepo.findById(tenantId, entry.id);
      expect(stored?.lines.map((line) => line.amountCents)).toEqual([amountCents, amountCents]);
    }

    const dates = { fromDate: "2026-12-01", toDate: "2026-12-31" };
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    const { trialBalance } = unwrap(await new GetTrialBalanceUseCase(deps).execute(dates, ctx));
    expect(trialBalance).toMatchObject({
      currency,
      totalDebitsCents: total,
      totalCreditsCents: total,
    });

    const { generalLedger } = unwrap(
      await new GetGeneralLedgerUseCase(deps).execute({ ...dates, accountId: debit.id }, ctx)
    );
    expect(generalLedger).toMatchObject({ currency, closingBalanceCents: total });
    expect(generalLedger.entries.map((entry) => entry.debitCents).sort((a, b) => a - b)).toEqual(
      amounts
    );
  });
});
