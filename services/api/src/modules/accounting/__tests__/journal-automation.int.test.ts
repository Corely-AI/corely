import { randomUUID } from "node:crypto";
import {
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CogsPostingService } from "../application/services/cogs-posting.service";
import { CreateLedgerAccountUseCase } from "../application/use-cases/create-ledger-account.usecase";
import { CreateJournalEntryUseCase } from "../application/use-cases/create-journal-entry.usecase";
import { SetupAccountingUseCase } from "../application/use-cases/setup-accounting.usecase";
import { PrismaAccountingLedgerTransaction } from "../infrastructure/adapters/prisma-accounting-ledger-transaction";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../infrastructure/adapters/prisma-accounting-repository.adapter";
import { PrismaAccountingSetupRepository } from "../infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import { CashEntryCreatedHandler } from "../infrastructure/events/cash-entry-created.handler";

const database = process.env.ACCOUNTING_TEST_DATABASE_URL;
const enabled =
  !!database &&
  /^postgres(?:ql)?:\/\/[^/]+\/corely_accounting_test_[a-z0-9_]+(?:\?.*)?$/.test(database);

describe.skipIf(!enabled)("pilot accounting automation in PostgreSQL", () => {
  let prisma: PrismaService;
  const tenantIds: string[] = [];
  const now = new Date("2026-12-01T10:00:00.000Z");

  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
  });

  afterAll(async () => {
    const where = { tenantId: { in: tenantIds } };
    try {
      await prisma.idempotencyKey.deleteMany({
        where: { OR: tenantIds.map((tenantId) => ({ key: { contains: tenantId } })) },
      });
      await prisma.extKv.deleteMany({ where });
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

  async function fixture() {
    const tenantId = randomUUID();
    tenantIds.push(tenantId);
    const legalEntityId = randomUUID();
    const workspaceId = randomUUID();
    const clock = new FixedClock(now);
    const ctx = {
      tenantId,
      workspaceId,
      userId: "fixture-accountant",
      metadata: { accountingLegalEntityId: legalEntityId },
    };
    const uow = new PrismaUnitOfWork(prisma);
    const deps = {
      logger: new NoopLogger(),
      uow,
      setupRepo: new PrismaAccountingSetupRepository(prisma),
      clock,
      audit: new PrismaAuditAdapter(prisma),
      commands: new PrismaIdempotencyAdapter(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, uow),
      idGenerator: { newId: randomUUID },
      settingsRepo: new PrismaAccountingSettingsRepository(prisma),
      entryRepo: new PrismaJournalEntryRepository(prisma),
      accountRepo: new PrismaLedgerAccountRepository(prisma),
      periodRepo: new PrismaAccountingPeriodRepository(prisma),
    };
    unwrap(
      await new SetupAccountingUseCase(deps).execute(
        {
          baseCurrency: "VND",
          fiscalYearStartMonthDay: "01-01",
          periodLockingEnabled: true,
          entryNumberPrefix: "JE",
          template: "minimal",
          vietnamesePilot: {
            legalEntityId,
            fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
            profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
            accountantConfirmed: true,
          },
        },
        ctx
      )
    );
    return { tenantId, ctx, deps, legalEntityId, workspaceId };
  }

  it("writes VND stock costs through the verified invoice workspace and configured accounts", async () => {
    const { tenantId, ctx, deps, legalEntityId, workspaceId } = await fixture();
    const accounts = new CreateLedgerAccountUseCase(deps);
    const cogs = unwrap(
      await accounts.execute(
        {
          code: "632",
          name: "Cost of sales",
          type: "Expense",
          systemAccountKey: "COGS",
          isActive: true,
        },
        ctx
      )
    ).account;
    const inventory = unwrap(
      await accounts.execute(
        {
          code: "156",
          name: "Inventory",
          type: "Asset",
          systemAccountKey: "Inventory",
          isActive: true,
        },
        ctx
      )
    ).account;
    const service = new CogsPostingService(
      deps.logger,
      new CreateJournalEntryUseCase(deps),
      deps.accountRepo,
      deps.entryRepo,
      deps.settingsRepo,
      {
        getWorkspaceById: async (owner, selected) =>
          owner === tenantId && selected === workspaceId
            ? {
                id: workspaceId,
                tenantId,
                legalEntityId,
                name: "Fixture workspace",
                onboardingStatus: "NEW",
                createdAt: now,
                updatedAt: now,
              }
            : null,
      }
    );
    const input = {
      invoiceId: "fixture-invoice",
      invoiceNumber: "VN-1",
      invoiceDate: "2026-12-01",
      legalEntityId,
      currency: "VND",
      lotAllocations: [
        {
          lotId: "fixture-lot",
          lotNumber: "L1",
          productName: "Fixture inventory",
          quantityPicked: 1,
          unitCostCents: 12_345,
        },
      ],
    };
    const invoiceCtx = { ...ctx, metadata: undefined };
    expect(
      await service.postCogsFromLots(input, { ...invoiceCtx, workspaceId: randomUUID() })
    ).toMatchObject({ journalEntryId: null, error: expect.stringMatching(/legal entity/) });
    expect(
      await service.postCogsFromLots({ ...input, legalEntityId: randomUUID() }, invoiceCtx)
    ).toMatchObject({ journalEntryId: null, error: expect.stringMatching(/legal entity/) });
    const result = await deps.uow.withinTransaction((tx) =>
      service.postCogsFromLots(input, invoiceCtx, tx)
    );
    expect(result.error).toBeUndefined();
    if (!result.journalEntryId) {
      throw new Error("The stock cost fixture did not create its journal entry.");
    }
    const stored = await deps.entryRepo.findById(tenantId, result.journalEntryId);
    expect(stored?.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ledgerAccountId: cogs.id,
          direction: "Debit",
          amountCents: 12_345,
          currency: "VND",
        }),
        expect.objectContaining({
          ledgerAccountId: inventory.id,
          direction: "Credit",
          amountCents: 12_345,
          currency: "VND",
        }),
      ])
    );
  });

  it("keeps a durable cash review and audit when a legacy event supplies no currency", async () => {
    const { tenantId, deps } = await fixture();
    const reviews = new PrismaExtKvAdapter(prisma);
    const handler = new CashEntryCreatedHandler(prisma, reviews, deps.audit, deps.commands);
    const entryId = randomUUID();
    const key = { tenantId, moduleId: "accounting", scope: "cash-entry-review", key: entryId };
    const event = {
      id: randomUUID(),
      tenantId,
      eventType: "cash.entry.created",
      payload: {
        entryId,
        registerId: "fixture-register",
        amountCents: 12_345,
        type: "IN",
        sourceType: "SALES",
        businessDate: "2026-12-01",
      },
    };

    vi.spyOn(deps.audit, "log").mockRejectedValueOnce(new Error("Fixture audit unavailable"));
    await expect(handler.handle(event)).rejects.toThrow("Fixture audit unavailable");
    expect(await reviews.get(key)).toBeNull();
    await Promise.all([handler.handle(event), handler.handle({ ...event, id: randomUUID() })]);
    expect(await reviews.get(key)).toMatchObject({
      value: {
        status: "REVIEW_REQUIRED",
        reason: "SOURCE_CURRENCY_UNCONFIRMED",
        sourceId: entryId,
        sourceAmount: 12_345,
      },
    });
    expect(
      await prisma.auditLog.count({
        where: { entityId: entryId, action: "accounting.cash-entry.review-required" },
      })
    ).toBe(1);
    expect(await prisma.journalEntry.count({ where: { tenantId } })).toBe(0);
  });
});
