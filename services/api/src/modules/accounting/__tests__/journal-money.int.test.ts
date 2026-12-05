import { randomUUID } from "node:crypto";
import {
  PrismaAuditAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, unwrap, ValidationError } from "@corely/kernel";
import { CreateJournalEntryInputSchema } from "@corely/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CreateJournalEntryUseCase } from "../application/use-cases/create-journal-entry.usecase";
import { GetBalanceSheetUseCase } from "../application/use-cases/get-balance-sheet.usecase";
import { GetGeneralLedgerUseCase } from "../application/use-cases/get-general-ledger.usecase";
import { GetProfitLossUseCase } from "../application/use-cases/get-profit-loss.usecase";
import { GetTrialBalanceUseCase } from "../application/use-cases/get-trial-balance.usecase";
import { PostJournalEntryUseCase } from "../application/use-cases/post-journal-entry.usecase";
import { ReverseJournalEntryUseCase } from "../application/use-cases/reverse-journal-entry.usecase";
import { SetupAccountingUseCase } from "../application/use-cases/setup-accounting.usecase";
import { UpdateJournalEntryUseCase } from "../application/use-cases/update-journal-entry.usecase";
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

  async function fixture(currency: string, entryNumberPrefix?: string) {
    const tenantId = randomUUID();
    tenantIds.push(tenantId);
    const ctx = { tenantId, userId: "fixture-accountant" };
    const logger = new NoopLogger();
    const clock = new FixedClock(new Date("2026-12-01T10:00:00.000Z"));
    const uow = new PrismaUnitOfWork(prisma);
    const deps = {
      logger,
      clock,
      uow,
      audit: new PrismaAuditAdapter(prisma),
      commands: new PrismaIdempotencyAdapter(prisma),
      setupRepo: new PrismaAccountingSetupRepository(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, uow),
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
          entryNumberPrefix: entryNumberPrefix ?? tenantId,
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
    const { id: defaultDebitAccountId } = debit;
    const { id: defaultCreditAccountId } = credit;

    async function create(
      amountCents: number,
      postingDate = "2026-12-01",
      debitAccountId = defaultDebitAccountId,
      creditAccountId = defaultCreditAccountId
    ) {
      const { entry } = unwrap(
        await new CreateJournalEntryUseCase(deps).execute(
          CreateJournalEntryInputSchema.parse({
            postingDate,
            memo: "Fixture journal",
            lines: [
              { ledgerAccountId: debitAccountId, direction: "Debit", amountCents, currency },
              { ledgerAccountId: creditAccountId, direction: "Credit", amountCents, currency },
            ],
          }),
          ctx
        )
      );
      return entry;
    }

    return { tenantId, ctx, deps, debit, credit, create };
  }

  it.each([
    { currency: "VND", amounts: [12_345, 2_500_000_001] },
    { currency: "EUR", amounts: [12_345] },
  ])("round-trips $currency through journals and report queries", async ({ currency, amounts }) => {
    const { tenantId, ctx, deps, debit, create } = await fixture(currency);
    const post = new PostJournalEntryUseCase(deps);
    for (const amountCents of amounts) {
      const { id } = await create(amountCents);
      const posted = unwrap(await post.execute({ entryId: id }, ctx)).entry;
      expect(posted.status).toBe("Posted");
      expect(posted.lines.map((line) => line.amountCents)).toEqual([amountCents, amountCents]);
      const stored = await deps.entryRepo.findById(tenantId, id);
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

  it("allocates the default journal number independently for different ledgers", async () => {
    const first = await fixture("VND", "JE");
    const second = await fixture("EUR", "JE");
    const [firstDraft, secondDraft] = await Promise.all([
      first.create(12_345),
      second.create(12_345),
    ]);
    const [firstPosted, secondPosted] = await Promise.all([
      new PostJournalEntryUseCase(first.deps).execute({ entryId: firstDraft.id }, first.ctx),
      new PostJournalEntryUseCase(second.deps).execute({ entryId: secondDraft.id }, second.ctx),
    ]);
    expect(unwrap(firstPosted).entry.entryNumber).toBe("JE000001");
    expect(unwrap(secondPosted).entry.entryNumber).toBe("JE000001");
  });

  it("reverses an eligible historical currency mismatch using the original units", async () => {
    const { ctx, deps, debit, create } = await fixture("EUR");
    const { id } = await create(12_345);
    const original = unwrap(
      await new PostJournalEntryUseCase(deps).execute({ entryId: id }, ctx)
    ).entry;
    // Simulate records posted before the ledger enforced the VND currency rule.
    await prisma.journalLine.updateMany({
      where: { tenantId: ctx.tenantId, journalEntryId: id },
      data: { currency: "VND" },
    });

    const { reversalEntry } = unwrap(
      await new ReverseJournalEntryUseCase(deps).execute(
        { entryId: id, reversalDate: "2026-12-02" },
        ctx
      )
    );
    expect(reversalEntry).toMatchObject({ reversesEntryId: id, status: "Posted" });
    expect(reversalEntry.lines).toHaveLength(2);
    for (const line of original.lines) {
      expect(reversalEntry.lines).toContainEqual(
        expect.objectContaining({
          ledgerAccountId: line.ledgerAccountId,
          direction: line.direction === "Debit" ? "Credit" : "Debit",
          amountCents: 12_345,
          currency: "VND",
        })
      );
    }
    const stored = await deps.entryRepo.findById(ctx.tenantId, id);
    expect(stored).toMatchObject({ status: "Reversed", reversedByEntryId: reversalEntry.id });
    const { generalLedger } = unwrap(
      await new GetGeneralLedgerUseCase(deps).execute(
        { fromDate: "2026-12-01", toDate: "2026-12-02", accountId: debit.id },
        ctx
      )
    );
    expect(generalLedger).toMatchObject({
      totalDebitsCents: 12_345,
      totalCreditsCents: 12_345,
      closingBalanceCents: 0,
    });
  });

  it("allows exact wide reversal while leaving a gated new posting and its sequence unchanged", async () => {
    const { ctx, deps, create } = await fixture("VND");
    const post = new PostJournalEntryUseCase(deps);
    const { id } = await create(2_500_000_001);
    unwrap(await post.execute({ entryId: id }, ctx));
    const draft = await create(2_500_000_001);
    const nextNumber = await deps.settingsRepo.findByTenant(ctx.tenantId);
    const reverse = new ReverseJournalEntryUseCase(deps);
    const input = { entryId: id, reversalDate: "2026-12-02" };

    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    try {
      const wideWriteRejected = {
        ok: false,
        error: expect.objectContaining({ message: expect.stringMatching(/legacy storage range/) }),
      };
      const update = new UpdateJournalEntryUseCase(deps);
      const edited = unwrap(
        await update.execute({ entryId: draft.id, memo: "New draft memo" }, ctx)
      ).entry;
      expect(edited.memo).toBe("New draft memo");
      const lines = edited.lines.map(({ ledgerAccountId, direction, amountCents, currency }) => ({
        ledgerAccountId,
        direction,
        amountCents,
        currency,
      }));
      const resaved = unwrap(
        await update.execute({ entryId: draft.id, lines: [...lines].reverse() }, ctx)
      ).entry;
      expect(resaved.lines.map(({ amountCents }) => amountCents)).toEqual([
        2_500_000_001, 2_500_000_001,
      ]);
      expect(
        await update.execute(
          {
            entryId: draft.id,
            lines: lines.map((line) => ({ ...line, amountCents: 2_500_000_002 })),
          },
          ctx
        )
      ).toMatchObject(wideWriteRejected);
      expect(
        await prisma.journalLine.count({
          where: { journalEntryId: draft.id, amountCents: 0, amountMinor: 2_500_000_001 },
        })
      ).toBe(2);
      expect(await post.execute({ entryId: draft.id }, ctx)).toMatchObject(wideWriteRejected);
      await deps.uow.withinTransaction(async (transaction) => {
        expect(await post.execute({ entryId: draft.id }, { ...ctx, transaction })).toMatchObject(
          wideWriteRejected
        );
      });
      expect((await deps.settingsRepo.findByTenant(ctx.tenantId))?.nextEntryNumber).toBe(
        nextNumber?.nextEntryNumber
      );
      expect(await deps.entryRepo.findById(ctx.tenantId, id)).toMatchObject({ status: "Posted" });
      expect(await deps.entryRepo.findById(ctx.tenantId, draft.id)).toMatchObject({
        status: "Draft",
      });
      expect(await prisma.journalEntry.count({ where: { tenantId: ctx.tenantId } })).toBe(2);
      const { reversalEntry } = unwrap(await reverse.execute(input, ctx));
      expect(reversalEntry.lines.map((line) => line.amountCents)).toEqual([
        2_500_000_001, 2_500_000_001,
      ]);
      const originalWhere = { tenantId: ctx.tenantId, journalEntryId: id };
      expect(
        await prisma.journalLine.count({ where: { ...originalWhere, amountMinor: 2_500_000_001 } })
      ).toBe(2);
      expect(
        await prisma.journalEntry.count({ where: { tenantId: ctx.tenantId, reversesEntryId: id } })
      ).toBe(1);
      expect((await deps.settingsRepo.findByTenant(ctx.tenantId))?.nextEntryNumber).toBe(
        (nextNumber?.nextEntryNumber ?? 0) + 1
      );
    } finally {
      vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    }
  });

  it("keeps representable net balances exact when gross activity exceeds the report contract", async () => {
    const { ctx, deps, debit, credit, create } = await fixture("VND");
    const max = Number.MAX_SAFE_INTEGER;
    const entries = [
      await create(max),
      await create(max - 1, "2026-12-02", credit.id, debit.id),
      await create(17, "2026-12-03"),
      await create(17, "2026-12-04", credit.id, debit.id),
    ];
    const post = new PostJournalEntryUseCase(deps);
    for (const entry of entries) {
      unwrap(await post.execute({ entryId: entry.id }, ctx));
    }

    const dates = { fromDate: "2026-12-01", toDate: "2026-12-31" };
    const { balanceSheet } = unwrap(
      await new GetBalanceSheetUseCase(deps).execute({ asOfDate: dates.toDate }, ctx)
    );
    expect(balanceSheet.assetAccounts).toContainEqual(
      expect.objectContaining({ ledgerAccountId: debit.id, balanceCents: 1 })
    );
    const { profitLoss } = unwrap(await new GetProfitLossUseCase(deps).execute(dates, ctx));
    expect(profitLoss.totalIncomeCents).toBe(1);

    const { generalLedger } = unwrap(
      await new GetGeneralLedgerUseCase(deps).execute(
        { fromDate: "2026-12-05", toDate: dates.toDate, accountId: debit.id },
        ctx
      )
    );
    expect(generalLedger.openingBalanceCents).toBe(1);

    const trial = new GetTrialBalanceUseCase(deps);
    const gross = await trial.execute(dates, ctx);
    expect(gross).toMatchObject({ ok: false, error: expect.any(ValidationError) });
    if (!gross.ok) {
      expect(gross.error.message).toMatch(/shorter date range/);
    }
    const { trialBalance } = unwrap(await trial.execute({ ...dates, fromDate: "2026-12-03" }, ctx));
    expect(trialBalance).toMatchObject({ totalDebitsCents: 34, totalCreditsCents: 34 });
  });
});
