import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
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
import { FixedClock, NoopLogger, unwrap, type AuditPort } from "@corely/kernel";
import { PrismaPartyQueryAdapter } from "../../party/infrastructure/prisma/prisma-party-query.adapter";
import { SetupAccountingUseCase } from "../application/use-cases/setup-accounting.usecase";
import { CreateLedgerAccountUseCase } from "../application/use-cases/create-ledger-account.usecase";
import { UpdateAccountingSettingsUseCase } from "../application/use-cases/update-accounting-settings.usecase";
import type { AccountingSetupRepoPort } from "../application/ports/accounting-setup-repository.port";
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
const confirmationTime = "2026-11-20T12:00:00.000Z";

describe.skipIf(!enabled)("Vietnamese Accounting setup in PostgreSQL", () => {
  let prisma: PrismaService;
  let audit: PrismaAuditAdapter;
  const tenantIds: string[] = [];

  const setupUseCase = (
    auditPort: AuditPort = audit,
    setupRepo: AccountingSetupRepoPort = new PrismaAccountingSetupRepository(prisma)
  ) =>
    new SetupAccountingUseCase({
      settingsRepo: new PrismaAccountingSettingsRepository(prisma),
      accountRepo: new PrismaLedgerAccountRepository(prisma),
      periodRepo: new PrismaAccountingPeriodRepository(prisma),
      setupRepo,
      uow: new PrismaUnitOfWork(prisma),
      audit: auditPort,
      logger: new NoopLogger(),
      clock: new FixedClock(new Date(confirmationTime)),
      idGenerator: { newId: randomUUID },
    });

  function fixture() {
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
      baseCurrency: "VND",
      fiscalYearStartMonthDay: "01-01",
      periodLockingEnabled: true,
      vietnamesePilot: {
        legalEntityId,
        fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
        profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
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
      await prisma.party.deleteMany({ where });
    } finally {
      try {
        await prisma.onModuleDestroy();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  it("creates one chart, fiscal year and audit record across concurrent activations", async () => {
    const { ctx, input, legalEntityId } = fixture();
    const command = setupUseCase();
    const requests = await Promise.all([command.execute(input, ctx), command.execute(input, ctx)]);
    const [first, retry] = requests.map((result) =>
      SetupAccountingOutputSchema.parse(unwrap(result))
    );
    expect(retry.settings).toEqual(first.settings);
    expect(retry.accounts).toEqual(first.accounts);
    expect(retry.periods).toEqual(first.periods);
    expect(first.settings).toMatchObject({
      baseCurrency: "VND",
      reportingProfile: {
        jurisdiction: "VN",
        regime: "TT133",
        fiscalYear: 2026,
        legalEntityId,
        confirmedAt: confirmationTime,
        confirmedBy: ctx.userId,
      },
    });
    const map = Object.fromEntries(
      first.accounts.map((account) => [account.systemAccountKey, account.code])
    );
    expect(map).toMatchObject({
      Cash: "1111",
      Bank: "1121",
      AR: "131",
      AP: "331",
      Revenue: "5113",
      OperatingExpense: "6422",
      InputVat: "1331",
      OutputVat: "33311",
    });
    expect(first.periods).toHaveLength(12);
    expect(first.periods[10]).toMatchObject({
      name: "Tháng 11/2026",
      fiscalYearId: "FY2026",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
    const where = { tenantId: ctx.tenantId };
    expect(await prisma.accountingSettings.count({ where })).toBe(1);
    expect(await prisma.accountingPeriod.count({ where })).toBe(12);
    expect(await prisma.ledgerAccount.count({ where })).toBe(first.accounts.length);
    expect(await prisma.auditLog.count({ where })).toBe(1);
  });

  it("requires verified legal entity scope for setup and retry", async () => {
    const { ctx, input } = fixture();
    const command = setupUseCase();
    expect(await command.execute(input, { ...ctx, metadata: {} })).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    unwrap(await command.execute(input, ctx));
    expect(
      await command.execute(
        { ...input, vietnamesePilot: undefined },
        { ...ctx, metadata: { accountingLegalEntityId: randomUUID() } }
      )
    ).toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("serializes chart changes with pilot activation and preserves mandatory period locking", async () => {
    const { ctx, input } = fixture();
    const setupRepo = new PrismaAccountingSetupRepository(prisma);
    const configured = Promise.withResolvers<void>();
    const finishActivation = Promise.withResolvers<void>();
    const activation = setupUseCase(audit, {
      lockLedger: (key, tx) => setupRepo.lockLedger(key, tx),
      async create(...args) {
        const inserted = await setupRepo.create(...args);
        configured.resolve();
        await finishActivation.promise;
        return inserted;
      },
    }).execute(input, ctx);
    await configured.promise;
    const uow = new PrismaUnitOfWork(prisma);
    const deps = {
      setupRepo,
      uow,
      audit,
      commands: new PrismaIdempotencyAdapter(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, uow),
      settingsRepo: new PrismaAccountingSettingsRepository(prisma),
      accountRepo: new PrismaLedgerAccountRepository(prisma),
      entryRepo: new PrismaJournalEntryRepository(prisma),
      periodRepo: new PrismaAccountingPeriodRepository(prisma),
      logger: new NoopLogger(),
      clock: new FixedClock(new Date(confirmationTime)),
      idGenerator: { newId: randomUUID },
    };
    const createAccount = new CreateLedgerAccountUseCase(deps);
    const account = {
      code: "998",
      name: "Fixture account",
      type: "Asset" as const,
      isActive: true,
    };
    const legacy = { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, userId: ctx.userId };
    const pending = createAccount.execute(account, legacy);
    finishActivation.resolve();
    unwrap(await activation);
    expect(await pending).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(await deps.accountRepo.findByCode(ctx.tenantId, account.code)).toBeNull();
    expect(unwrap(await createAccount.execute(account, ctx)).account.code).toBe(account.code);

    const update = new UpdateAccountingSettingsUseCase(deps);
    expect(await update.execute({ periodLockingEnabled: false }, ctx)).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await update.execute({ entryNumberPrefix: "X" }, legacy)).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(await deps.settingsRepo.findByTenant(ctx.tenantId)).toMatchObject({
      periodLockingEnabled: true,
    });
  });

  it("posts one reviewed opening balance across concurrent approvals", async () => {
    const { ctx, input, legalEntityId } = fixture();
    const ledger = unwrap(await setupUseCase().execute(input, ctx));
    const cash = ledger.accounts.find((account) => account.systemAccountKey === "Cash");
    const equity = ledger.accounts.find((account) => account.type === "Equity");
    const receivable = ledger.accounts.find((account) => account.systemAccountKey === "AR");
    const payable = ledger.accounts.find((account) => account.systemAccountKey === "AP");
    if (!cash || !equity || !receivable || !payable) {
      throw new Error("Expected the approved pilot opening accounts to be seeded");
    }
    const opening = PreviewOpeningBalancesInputSchema.parse({
      postingDate: "2026-11-01",
      sourceRef: "2026-10 approved trial balance",
      lines: [
        { accountId: cash.id, direction: "Debit", amountMinor: 12_345 },
        { accountId: equity.id, direction: "Credit", amountMinor: 12_345 },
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
    expect(preview).toMatchObject({ debitMinor: 12_345, creditMinor: 12_345, currency: "VND" });
    await expect(
      service.preview(opening, { ...actor, legalEntityId: randomUUID() })
    ).rejects.toThrow(/this legal entity/);
    const supplier = await prisma.party.create({
      data: {
        tenantId: actor.tenantId,
        displayName: "Example supplier",
        roles: { create: { tenantId: actor.tenantId, role: "SUPPLIER" } },
      },
    });
    const payableOpening = PreviewOpeningBalancesInputSchema.parse({
      ...opening,
      lines: [
        opening.lines[0],
        {
          ...opening.lines[1],
          accountId: payable.id,
          outstandingItem: { kind: "supplier", partyId: supplier.id, documentRef: "BILL-1" },
        },
      ],
    });
    const payablePreview = await service.preview(payableOpening, actor);
    expect(payablePreview).toMatchObject({
      debitMinor: 12_345,
      creditMinor: 12_345,
    });
    const wrongParty = PreviewOpeningBalancesInputSchema.parse({
      ...opening,
      lines: [
        {
          ...opening.lines[0],
          accountId: receivable.id,
          outstandingItem: { kind: "customer", partyId: supplier.id, documentRef: "INV-1" },
        },
        opening.lines[1],
      ],
    });
    await expect(service.preview(wrongParty, actor)).rejects.toThrow(/matching customer/);
    const command = {
      opening: payableOpening,
      reviewFingerprint: payablePreview.reviewFingerprint,
    };
    await expect(
      service.approve({ ...command, opening: { ...payableOpening, sourceRef: "Changed" } }, actor)
    ).rejects.toThrow(/Preview/);
    const [approved, repeated] = await Promise.all([
      service.approve(command, actor),
      service.approve(command, actor),
    ]);
    expect(repeated).toEqual(approved);
    const stored = await prisma.journalEntry.findFirstOrThrow({
      where: { id: approved.entryId, tenantId: ctx.tenantId },
      include: { lines: true },
    });
    expect(stored).toMatchObject({
      status: "Posted",
      postedBy: ctx.userId,
      sourceRef: opening.sourceRef,
    });
    expect(stored.lines.map((line) => String(line.amountCents))).toEqual(["12345", "12345"]);
    expect(
      await prisma.auditLog.count({ where: { tenantId: ctx.tenantId, entityId: approved.entryId } })
    ).toBe(1);
    await prisma.journalEntry.update({
      where: { id: approved.entryId },
      data: { status: "Reversed" },
    });
    await expect(service.approve(command, actor)).rejects.toThrow(/were reversed/);
  });

  it("does not reinterpret an existing standard ledger", async () => {
    const { ctx, input } = fixture();
    const command = setupUseCase();
    const existing = unwrap(
      await command.execute({ ...input, baseCurrency: "EUR", vietnamesePilot: undefined }, ctx)
    );
    expect(await command.execute(input, ctx)).toMatchObject({ error: { code: "CONFLICT" } });
    expect(
      await prisma.accountingSettings.findUnique({ where: { tenantId: ctx.tenantId } })
    ).toMatchObject({
      id: existing.settings.id,
      baseCurrency: "EUR",
      reportingProfile: null,
    });
  });

  it("rolls back setup if the activation cannot be audited", async () => {
    const { ctx, input } = fixture();
    const command = setupUseCase({
      log: async () => {
        throw new Error("audit unavailable");
      },
    });
    await expect(command.execute(input, ctx)).rejects.toThrow("audit unavailable");
    const where = { tenantId: ctx.tenantId };
    expect(await prisma.accountingSettings.count({ where })).toBe(0);
    expect(await prisma.accountingPeriod.count({ where })).toBe(0);
    expect(await prisma.ledgerAccount.count({ where })).toBe(0);
  });
});
