import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  PreviewOpeningBalancesInputSchema,
  SetupAccountingInputSchema,
  SetupAccountingOutputSchema,
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, unwrap } from "@corely/kernel";
import { PrismaPartyQueryAdapter } from "../../party/infrastructure/prisma/prisma-party-query.adapter";
import { SetupAccountingUseCase } from "../application/use-cases/setup-accounting.usecase";
import { CreateJournalEntryUseCase } from "../application/use-cases/create-journal-entry.usecase";
import { PostJournalEntryUseCase } from "../application/use-cases/post-journal-entry.usecase";
import { UpdateAccountingSettingsUseCase } from "../application/use-cases/update-accounting-settings.usecase";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../infrastructure/adapters/prisma-accounting-repository.adapter";
import { PrismaAccountingSetupRepository } from "../infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import { PrismaAccountingLedgerTransaction } from "../infrastructure/adapters/prisma-accounting-ledger-transaction";
import { OpeningBalancesService } from "../application/services/opening-balances.service";

const url = process.env.ACCOUNTING_SETUP_TEST_DATABASE_URL;
const enabled =
  !!url &&
  /^postgres(?:ql)?:\/\/[^/]+\/corely_accounting_test_setup_[a-z0-9_]+(?:\?.*)?$/.test(url);
const confirmationTime = "2026-12-01T09:30:00.000Z";

describe.skipIf(!enabled)("German Accounting setup in PostgreSQL", () => {
  let prisma: PrismaService;
  let audit: PrismaAuditAdapter;
  const tenantIds: string[] = [];

  const repositories = () => ({
    settingsRepo: new PrismaAccountingSettingsRepository(prisma),
    accountRepo: new PrismaLedgerAccountRepository(prisma),
    periodRepo: new PrismaAccountingPeriodRepository(prisma),
    setupRepo: new PrismaAccountingSetupRepository(prisma),
    uow: new PrismaUnitOfWork(prisma),
    audit,
    logger: new NoopLogger(),
    clock: new FixedClock(new Date(confirmationTime)),
    idGenerator: { newId: randomUUID },
  });

  function fixture(fiscalYear = 2026) {
    const tenantId = randomUUID();
    tenantIds.push(tenantId);
    const legalEntityId = randomUUID();
    const ctx = {
      tenantId,
      workspaceId: randomUUID(),
      userId: randomUUID(),
      metadata: { accountingLegalEntityId: legalEntityId },
    };
    const input = SetupAccountingInputSchema.parse({
      baseCurrency: "EUR",
      fiscalYearStartMonthDay: "01-01",
      periodLockingEnabled: true,
      germanProfile: {
        legalEntityId,
        fiscalYear,
        profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
        accountantConfirmed: true,
      },
    });
    return { ctx, input, legalEntityId };
  }

  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", url);
    prisma = new PrismaService();
    audit = new PrismaAuditAdapter(prisma);
  });

  afterAll(async () => {
    if (!prisma) {
      return;
    }
    const where = { tenantId: { in: tenantIds } };
    try {
      await prisma.auditLog.deleteMany({ where });
      await prisma.journalEntry.deleteMany({ where });
      await prisma.accountingPeriod.deleteMany({ where });
      await prisma.ledgerAccount.deleteMany({ where });
      await prisma.accountingSettings.deleteMany({ where });
    } finally {
      try {
        await prisma.onModuleDestroy();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  it("creates one SKR03 ledger, German periods and audit record across concurrent setups", async () => {
    const { ctx, input, legalEntityId } = fixture();
    const command = new SetupAccountingUseCase(repositories());
    const [first, retry] = (
      await Promise.all([command.execute(input, ctx), command.execute(input, ctx)])
    ).map((result) => SetupAccountingOutputSchema.parse(unwrap(result)));

    expect(retry).toEqual(first);
    expect(first.settings).toMatchObject({
      baseCurrency: "EUR",
      periodLockingEnabled: true,
      reportingProfile: {
        jurisdiction: "DE",
        regime: "HGB",
        chartOfAccounts: "SKR03",
        fiscalYear: 2026,
        profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
        legalEntityId,
        confirmedBy: ctx.userId,
        confirmedAt: confirmationTime,
      },
    });
    expect(
      Object.fromEntries(first.accounts.map((account) => [account.systemAccountKey, account.code]))
    ).toMatchObject({
      Cash: "1000",
      Bank: "1200",
      AR: "1400",
      AP: "1600",
      InputVat: "1576",
      COGS: "3200",
      Inventory: "3980",
      OutputVat: "1776",
      Revenue: "8400",
      OperatingExpense: "4900",
    });
    expect(first.periods).toHaveLength(12);
    expect(first.periods[2]).toMatchObject({
      name: "März 2026",
      fiscalYearId: "FY2026",
      startDate: "2026-03-01",
      endDate: "2026-03-31",
    });

    const where = { tenantId: ctx.tenantId };
    expect(await prisma.accountingSettings.count({ where })).toBe(1);
    expect(await prisma.accountingPeriod.count({ where })).toBe(12);
    expect(
      await prisma.auditLog.count({
        where: { ...where, action: "accounting.german-profile.activated" },
      })
    ).toBe(1);
  });

  it("rejects German setup outside EUR, calendar year and period locking", async () => {
    const { ctx, input } = fixture();
    const command = new SetupAccountingUseCase(repositories());
    for (const invalid of [
      { ...input, baseCurrency: "VND" },
      { ...input, fiscalYearStartMonthDay: "04-01" },
      { ...input, periodLockingEnabled: false },
    ]) {
      expect(await command.execute(invalid, ctx)).toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
    }
    expect(await command.execute(input, { ...ctx, metadata: {} })).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(await prisma.accountingSettings.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
  });

  it("refuses to rebind a German ledger to another profile", async () => {
    const { ctx, input, legalEntityId } = fixture();
    const command = new SetupAccountingUseCase(repositories());
    unwrap(await command.execute(input, ctx));

    const otherYear = fixture(2027).input;
    expect(
      await command.execute(
        { ...otherYear, germanProfile: { ...otherYear.germanProfile!, legalEntityId } },
        ctx
      )
    ).toMatchObject({ error: { code: "CONFLICT" } });
    expect(
      await command.execute(
        {
          ...input,
          baseCurrency: "VND",
          germanProfile: undefined,
          vietnamesePilot: {
            legalEntityId,
            fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
            profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
            accountantConfirmed: true,
          },
        },
        ctx
      )
    ).toMatchObject({ error: { code: "CONFLICT" } });

    const uow = new PrismaUnitOfWork(prisma);
    const update = new UpdateAccountingSettingsUseCase({
      ...repositories(),
      uow,
      commands: new PrismaIdempotencyAdapter(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, uow),
      entryRepo: new PrismaJournalEntryRepository(prisma),
    });
    expect(await update.execute({ periodLockingEnabled: false }, ctx)).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("approves EUR opening balances as an Eröffnungsbilanz", async () => {
    const { ctx, input, legalEntityId } = fixture();
    const ledger = unwrap(await new SetupAccountingUseCase(repositories()).execute(input, ctx));
    const bank = ledger.accounts.find((account) => account.systemAccountKey === "Bank");
    const capital = ledger.accounts.find((account) => account.systemAccountKey === "OwnersEquity");
    if (!bank || !capital) {
      throw new Error("Expected SKR03 bank and capital accounts");
    }
    const opening = PreviewOpeningBalancesInputSchema.parse({
      postingDate: "2026-01-01",
      sourceRef: "Schlussbilanz 31.12.2025",
      lines: [
        { accountId: bank.id, direction: "Debit", amountMinor: 2_500_000 },
        { accountId: capital.id, direction: "Credit", amountMinor: 2_500_000 },
      ],
    });
    const service = new OpeningBalancesService(
      new PrismaAccountingSettingsRepository(prisma),
      new PrismaLedgerAccountRepository(prisma),
      new PrismaJournalEntryRepository(prisma),
      new PrismaAccountingPeriodRepository(prisma),
      new PrismaPartyQueryAdapter(prisma),
      new PrismaAccountingLedgerTransaction(prisma, new PrismaUnitOfWork(prisma)),
      new FixedClock(new Date(confirmationTime)),
      audit
    );
    const actor = { tenantId: ctx.tenantId, legalEntityId, userId: ctx.userId };
    const preview = await service.preview(opening, actor);
    expect(preview).toMatchObject({ currency: "EUR", debitMinor: 2_500_000 });

    const { entryId } = await service.approve(
      { opening, reviewFingerprint: preview.reviewFingerprint },
      actor
    );
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { tenantId: ctx.tenantId, id: entryId },
      include: { lines: true },
    });
    expect(entry).toMatchObject({ status: "Posted", memo: "Eröffnungsbilanz" });
    expect(entry.lines.every((line) => line.currency === "EUR")).toBe(true);
  });

  it("opens the next fiscal year on first posting and keeps earlier years closed", async () => {
    const { ctx, input } = fixture(2025);
    const ledger = unwrap(await new SetupAccountingUseCase(repositories()).execute(input, ctx));
    const bank = ledger.accounts.find((account) => account.systemAccountKey === "Bank");
    const capital = ledger.accounts.find((account) => account.systemAccountKey === "OwnersEquity");
    if (!bank || !capital) {
      throw new Error("Expected SKR03 bank and capital accounts");
    }
    const uow = new PrismaUnitOfWork(prisma);
    const deps = {
      ...repositories(),
      uow,
      commands: new PrismaIdempotencyAdapter(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, uow),
      entryRepo: new PrismaJournalEntryRepository(prisma),
    };
    const draft = (postingDate: string) =>
      new CreateJournalEntryUseCase(deps).execute(
        {
          postingDate,
          memo: "Einlage",
          lines: [
            { ledgerAccountId: bank.id, direction: "Debit", amountCents: 10_000, currency: "EUR" },
            {
              ledgerAccountId: capital.id,
              direction: "Credit",
              amountCents: 10_000,
              currency: "EUR",
            },
          ],
        },
        ctx
      );
    const created = unwrap(await draft("2026-02-10"));
    const posted = unwrap(
      await new PostJournalEntryUseCase(deps).execute({ entryId: created.entry.id }, ctx)
    );
    expect(posted.entry.status).toBe("Posted");

    const where = { tenantId: ctx.tenantId };
    expect(await prisma.accountingPeriod.count({ where })).toBe(24);
    expect(
      await prisma.accountingPeriod.findFirst({
        where: { ...where, startDate: new Date("2026-02-01") },
      })
    ).toMatchObject({ name: "Februar 2026", fiscalYearId: "FY2026" });
    expect(
      await prisma.auditLog.count({ where: { ...where, action: "accounting.fiscal-year.opened" } })
    ).toBe(1);

    const early = unwrap(await draft("2024-12-31"));
    expect(
      await new PostJournalEntryUseCase(deps).execute({ entryId: early.entry.id }, ctx)
    ).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect(await prisma.accountingPeriod.count({ where })).toBe(24);
  });
});
