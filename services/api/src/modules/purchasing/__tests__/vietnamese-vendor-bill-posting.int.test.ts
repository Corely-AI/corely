import { randomUUID } from "node:crypto";
import {
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  VendorBillVatReviewSchema,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, parseLocalDate, unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import { ClosePeriodUseCase } from "../../accounting/application/use-cases/close-period.usecase";
import { CreateJournalEntryUseCase } from "../../accounting/application/use-cases/create-journal-entry.usecase";
import { GetSetupStatusUseCase } from "../../accounting/application/use-cases/get-setup-status.usecase";
import { ListLedgerAccountsUseCase } from "../../accounting/application/use-cases/list-ledger-accounts.usecase";
import { PostJournalEntryUseCase } from "../../accounting/application/use-cases/post-journal-entry.usecase";
import { SetupAccountingUseCase } from "../../accounting/application/use-cases/setup-accounting.usecase";
import { PrismaAccountingLedgerTransaction } from "../../accounting/infrastructure/adapters/prisma-accounting-ledger-transaction";
import { PrismaAccountingSetupRepository } from "../../accounting/infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../../accounting/infrastructure/adapters/prisma-accounting-repository.adapter";
import { VietnameseVendorBillPosting } from "../application/vietnamese-vendor-bill-posting";
import type { VendorBillDeps } from "../application/use-cases/purchasing-bill.deps";
import type { PaymentDeps } from "../application/use-cases/purchasing-payment.deps";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { PrismaBillPaymentRepository } from "../infrastructure/adapters/prisma-bill-payment-repository.adapter";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PrismaVendorBillVatBasisAdapter } from "../infrastructure/adapters/prisma-vendor-bill-vat-basis.adapter";
import { registerVietnameseVendorBillDraftCases } from "./vietnamese-vendor-bill-draft.cases";

const database = process.env.VENDOR_BILL_POSTING_TEST_DATABASE_URL;
const context = { tenantId: randomUUID(), workspaceId: randomUUID(), userId: randomUUID() };
const legalEntityId = randomUUID();
const supplierPartyId = randomUUID();
const now = new Date("2026-12-01T04:30:00Z");
const clock = new FixedClock(now);
const ids = { newId: randomUUID };

describe.skipIf(!database)("Vietnamese supplier ledger with PostgreSQL", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      !/^\/corely_vendor_bill_posting_test(?:_\w+)?$/.test(target.pathname) ||
      target.searchParams.has("host")
    ) {
      throw new Error(
        "VENDOR_BILL_POSTING_TEST_DATABASE_URL must point to a dedicated local test database"
      );
    }
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    const where = { tenantId: context.tenantId };
    if (prisma) {
      await prisma.idempotencyKey.deleteMany({
        where: { OR: [where, { key: { contains: context.tenantId } }] },
      });
      await prisma.auditLog.deleteMany({ where });
      await prisma.vendorBill.deleteMany({ where });
      await prisma.journalEntry.deleteMany({ where });
      await prisma.ledgerAccount.deleteMany({ where });
      await prisma.accountingPeriod.deleteMany({ where });
      await prisma.accountingSettings.deleteMany({ where });
      await prisma.onModuleDestroy();
    }
    vi.unstubAllEnvs();
  });

  it("posts deduction once, rolls back a failed source update and reconciles exact settlements", async () => {
    const { tenantId, workspaceId, userId } = context;
    const uow = new PrismaUnitOfWork(prisma);
    const billAudit = new PrismaAuditAdapter(prisma);
    const accountingDeps = {
      uow,
      clock,
      idGenerator: ids,
      logger: new NoopLogger(),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, uow),
      setupRepo: new PrismaAccountingSetupRepository(prisma),
      audit: new PrismaAuditAdapter(prisma),
      commands: new PrismaIdempotencyAdapter(prisma),
      settingsRepo: new PrismaAccountingSettingsRepository(prisma),
      entryRepo: new PrismaJournalEntryRepository(prisma),
      accountRepo: new PrismaLedgerAccountRepository(prisma),
      periodRepo: new PrismaAccountingPeriodRepository(prisma),
    };
    const accountingContext = { ...context, metadata: { accountingLegalEntityId: legalEntityId } };
    unwrap(
      await new SetupAccountingUseCase(accountingDeps).execute(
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
        accountingContext
      )
    );

    const bill = VendorBillAggregate.createDraft({
      id: randomUUID(),
      tenantId,
      workspaceId,
      currency: "VND",
      amountScale: 0,
      billNumber: "VN-SUPPLIER-FIXTURE",
      supplierPartyId,
      billDate: parseLocalDate("2026-11-21"),
      dueDate: parseLocalDate("2026-12-07"),
      lineItems: [
        {
          id: randomUUID(),
          description: "Service from supplier",
          quantity: 1,
          unitCostCents: 5_000_000_001,
        },
      ],
      now,
    });
    bill.approve(now, now);
    const review = VendorBillVatReviewSchema.parse({
      vendorBillId: bill.id,
      supplierPartyId,
      taxDate: bill.billDate,
      billRevision: bill.updatedAt.toISOString(),
      invoiceEvidenceRef: "Supplier tax invoice VN-SUPPLIER-FIXTURE",
      invoiceGrossMinor: 5_000_000_001,
      inputVatMinor: 184_000_000,
      supplierDayGrossMinor: 5_000_000_001,
      deductibleVatMinor: 159_000_000,
      nonDeductibleVatMinor: 25_000_000,
      nonCashEvidenceRef: "Approved synthetic bank evidence",
      reason: "Synthetic approved deduction scenario",
      currency: "VND",
      ruleVersion: "VN-input-VAT-2026-11",
      vatProfileId: "synthetic-vat-profile",
      version: 1,
      reviewedBy: userId,
      reviewedAt: now.toISOString(),
    });
    const billRepo = new PrismaVendorBillRepository(prisma);
    const payments = new PrismaBillPaymentRepository(prisma);
    const basis = new PrismaVendorBillVatBasisAdapter(prisma, uow);
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    await expect(billRepo.create(tenantId, bill)).rejects.toThrow(/has not enabled amounts/);
    expect(await billRepo.findById(tenantId, bill.id, workspaceId)).toBeNull();
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    await billRepo.create(tenantId, bill);
    const storedBill = await prisma.vendorBill.findUniqueOrThrow({
      where: { id: bill.id },
      include: { lines: true },
    });
    expect(storedBill.totalCents).toBe(0);
    expect(storedBill.totalMinor?.toString()).toBe("5000000001");
    expect(storedBill.lines[0]?.unitCostCents).toBe(0);
    expect(storedBill.lines[0]?.unitCostMinor?.toString()).toBe("5000000001");
    expect(await basis.read({ tenantId, workspaceId, billId: bill.id })).toMatchObject({
      grossMinor: 5_000_000_001,
      lines: [{ unitCostMinor: 5_000_000_001 }],
    });
    const posting = new VietnameseVendorBillPosting({
      entitlements: { isAppEnabled: async () => true },
      workspaces: {
        getWorkspaceByIdWithLegalEntity: async (tenant, workspace) =>
          tenant === tenantId && workspace === workspaceId
            ? {
                id: workspaceId,
                tenantId,
                legalEntityId,
                name: "Vietnam posting fixture",
                createdAt: now,
                updatedAt: now,
                onboardingStatus: "DONE",
                legalEntity: {
                  id: legalEntityId,
                  tenantId,
                  legalName: "Vietnam posting fixture",
                  kind: "COMPANY",
                  countryCode: "VN",
                  currency: "VND",
                  createdAt: now,
                  updatedAt: now,
                },
              }
            : null,
      },
      basis,
      reviews: { get: async () => ({ review, stale: false }) },
      bills: billRepo,
      payments,
      audit: billAudit,
      clock,
      ids,
      accounting: {
        getSetupStatus: new GetSetupStatusUseCase(accountingDeps),
        listLedgerAccounts: new ListLedgerAccountsUseCase(accountingDeps),
        createJournalEntry: new CreateJournalEntryUseCase(accountingDeps),
        postJournalEntry: new PostJournalEntryUseCase(accountingDeps),
      },
      idempotency: new PrismaIdempotencyStorageAdapter(prisma),
    });
    const scope = await posting.resolveScope(context);
    if (!scope) {
      throw new Error("Fixture should resolve a Vietnamese company.");
    }
    await expect(posting.resolveScope({ ...context, workspaceId: randomUUID() })).rejects.toThrow(
      /workspace/
    );
    const failAudit = vi
      .spyOn(billAudit, "log")
      .mockRejectedValueOnce(new Error("Fixture purchasing audit failure"));
    await expect(posting.post(bill.id, scope, context)).rejects.toThrow(/audit failure/);
    expect(await prisma.journalEntry.count({ where: { tenantId } })).toBe(0);
    expect((await billRepo.findById(tenantId, bill.id, workspaceId))?.status).toBe("APPROVED");
    failAudit.mockRestore();

    const [posted, samePost] = await Promise.all([
      posting.post(bill.id, scope, context),
      posting.post(bill.id, scope, context),
    ]);
    expect(posted.vendorBill.postedJournalEntryId).toBe(samePost.vendorBill.postedJournalEntryId);
    const journal = await accountingDeps.entryRepo.findById(
      tenantId,
      posted.vendorBill.postedJournalEntryId!
    );
    const { accounts } = await accountingDeps.accountRepo.list(tenantId, {});
    const codesById = new Map(accounts.map((account) => [account.id, account.code]));
    expect(
      journal?.lines.map((line) => [
        codesById.get(line.ledgerAccountId),
        line.direction,
        line.amountCents.toString(),
      ])
    ).toEqual(
      expect.arrayContaining([
        ["6422", "Debit", "4841000001"],
        ["1331", "Debit", "159000000"],
        ["331", "Credit", "5000000001"],
      ])
    );

    const first = {
      vendorBillId: bill.id,
      currency: "VND",
      amountCents: 100_000_000,
      paymentDate: "2026-11-28",
      method: "BANK_TRANSFER" as const,
      idempotencyKey: "test-payment-first",
    };
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    await Promise.all([
      posting.recordPayment(first, scope, context),
      posting.recordPayment(first, scope, context),
    ]);
    await expect(
      posting.recordPayment({ ...first, amountCents: 1 }, scope, context)
    ).rejects.toThrow(/different details/);
    expect((await billRepo.findById(tenantId, bill.id, workspaceId))?.totals.dueCents).toBe(
      4_900_000_001
    );
    await expect(
      posting.recordPayment(
        { ...first, amountCents: 2_500_000_001, idempotencyKey: "paused-wide-payment" },
        scope,
        context
      )
    ).rejects.toThrow(/has not enabled amounts/);
    expect(await payments.listByBill(tenantId, bill.id)).toHaveLength(1);
    expect(await prisma.journalEntry.count({ where: { tenantId, status: "Posted" } })).toBe(2);
    const second = await posting.recordPayment(
      { ...first, amountCents: 2_100_000_000, idempotencyKey: "test-payment-second" },
      scope,
      context
    );
    expect(second.vendorBill.totals).toMatchObject({
      paidCents: 2_200_000_000,
      dueCents: 2_800_000_001,
    });
    const afterPause = await prisma.vendorBill.findUniqueOrThrow({
      where: { id: bill.id },
      include: { lines: true },
    });
    expect(afterPause.paidMinor?.toString()).toBe("2200000000");
    expect(afterPause.dueMinor?.toString()).toBe("2800000001");
    expect(afterPause.lines[0]?.unitCostMinor?.toString()).toBe("5000000001");
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");

    const november = await accountingDeps.periodRepo.findPeriodContainingDate(
      tenantId,
      "2026-11-28"
    );
    unwrap(
      await new ClosePeriodUseCase(accountingDeps).execute(
        {
          periodId: november!.id,
          reason: "Closed fixture month",
          idempotencyKey: "close-november",
        },
        accountingContext
      )
    );
    const final = { ...first, amountCents: 2_800_000_001, idempotencyKey: "test-payment-final" };
    const journalIds = () =>
      prisma.journalEntry.findMany({
        where: { tenantId },
        select: { id: true },
        orderBy: { id: "asc" },
      });
    const beforeClosedAttempt = await journalIds();
    const paymentsBeforeClosedAttempt = await payments.listByBill(tenantId, bill.id);
    await expect(posting.recordPayment(final, scope, context)).rejects.toThrow(/closed/);
    expect(await journalIds()).toEqual(beforeClosedAttempt);
    expect(await payments.listByBill(tenantId, bill.id)).toEqual(paymentsBeforeClosedAttempt);
    expect((await billRepo.findById(tenantId, bill.id, workspaceId))?.totals.dueCents).toBe(
      2_800_000_001
    );
    const settled = await posting.recordPayment(
      { ...final, paymentDate: "2026-12-01" },
      scope,
      context
    );
    expect(settled.vendorBill).toMatchObject({
      status: "PAID",
      amountScale: 0,
      totals: { dueCents: 0, paidCents: 5_000_000_001 },
    });
    const settledPayments = await payments.listByBill(tenantId, bill.id);
    expect(settledPayments.map((item) => item.amountCents).sort((a, b) => a - b)).toEqual([
      100_000_000, 2_100_000_000, 2_800_000_001,
    ]);
    for (const payment of settledPayments) {
      const journal = await accountingDeps.entryRepo.findById(tenantId, payment.journalEntryId!);
      expect(journal).toMatchObject({
        status: "Posted",
        sourceType: "BillPayment",
        sourceId: payment.id,
      });
      expect(
        journal?.lines.map((line) => [
          codesById.get(line.ledgerAccountId),
          line.direction,
          line.amountCents,
        ])
      ).toEqual(
        expect.arrayContaining([
          ["331", "Debit", payment.amountCents],
          ["1121", "Credit", payment.amountCents],
        ])
      );
      expect(journal?.lines).toHaveLength(2);
    }
    const storedPayments = await prisma.billPayment.findMany({ where: { vendorBillId: bill.id } });
    expect(
      storedPayments.map(({ amountCents, amountMinor }) => [amountCents, amountMinor?.toString()])
    ).toEqual(
      expect.arrayContaining([
        [100_000_000, undefined],
        [2_100_000_000, undefined],
        [0, "2800000001"],
      ])
    );
    expect(await prisma.journalEntry.count({ where: { tenantId, status: "Posted" } })).toBe(4);
  });

  it("saves metadata on an established wide draft but rejects new wide lines while paused", async () => {
    const { tenantId, workspaceId } = context;
    const bills = new PrismaVendorBillRepository(prisma);
    const draft = VendorBillAggregate.createDraft({
      id: randomUUID(),
      billNumber: "VN-WIDE-DRAFT-FIXTURE",
      tenantId,
      workspaceId,
      currency: "VND",
      amountScale: 0,
      supplierPartyId,
      billDate: parseLocalDate("2026-11-21"),
      dueDate: parseLocalDate("2026-12-07"),
      lineItems: [
        {
          id: randomUUID(),
          description: "Established charge",
          quantity: 1,
          unitCostCents: 2_500_000_001,
        },
      ],
      now,
    });
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    await bills.create(tenantId, draft);
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");

    const current = (await bills.findById(tenantId, draft.id, workspaceId))!;
    current.updateHeader({ notes: "Reviewed the original" }, now);
    await bills.save(tenantId, current);
    const saved = (await bills.findById(tenantId, draft.id, workspaceId))!;
    expect(saved).toMatchObject({
      notes: "Reviewed the original",
      totals: { totalCents: 2_500_000_001 },
      lineItems: draft.lineItems,
    });

    saved.replaceLineItems([{ ...saved.lineItems[0], id: randomUUID() }], now);
    await expect(bills.save(tenantId, saved)).rejects.toThrow(/has not enabled amounts/);
    expect(await bills.findById(tenantId, draft.id, workspaceId)).toMatchObject({
      notes: "Reviewed the original",
      totals: { totalCents: 2_500_000_001 },
      lineItems: draft.lineItems,
    });
  });

  registerVietnameseVendorBillDraftCases(() => ({
    prisma,
    context,
    legalEntityId,
    supplierPartyId,
    now,
    clock,
    ids,
  }));

  it("reads legacy bill and payment amounts through every purchasing projection", async () => {
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    const { tenantId, workspaceId } = context;
    const billId = randomUUID();
    const paymentId = randomUUID();
    await prisma.vendorBill.create({
      data: {
        id: billId,
        tenantId,
        workspaceId,
        supplierPartyId,
        billNumber: "VN-LEGACY-FIXTURE",
        currency: "VND",
        subtotalCents: 45_000,
        taxCents: 5_000,
        totalCents: 50_000,
        paidCents: 12_000,
        dueCents: 38_000,
        lines: { create: { description: "Legacy fixture", quantity: 1, unitCostCents: 45_000 } },
        payments: {
          create: {
            id: paymentId,
            tenantId,
            currency: "VND",
            paymentDate: now,
            method: "BANK_TRANSFER",
            amountCents: 12_000,
          },
        },
      },
    });
    const bills = new PrismaVendorBillRepository(prisma);
    const payments = new PrismaBillPaymentRepository(prisma);
    const basis = new PrismaVendorBillVatBasisAdapter(prisma, new PrismaUnitOfWork(prisma));
    const totals = {
      subtotalCents: 45_000,
      taxCents: 5_000,
      totalCents: 50_000,
      paidCents: 12_000,
      dueCents: 38_000,
    };
    expect(await bills.findById(tenantId, billId, workspaceId)).toMatchObject({
      amountScale: null,
      totals,
      lineItems: [{ unitCostCents: 45_000 }],
      payments: [{ amountCents: 12_000 }],
    });
    expect((await bills.list(tenantId, { workspaceId })).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: billId, totals })])
    );
    expect(
      await bills.findBySupplierBillNumber(tenantId, supplierPartyId, "VN-LEGACY-FIXTURE")
    ).toMatchObject({ totals });
    expect(await payments.findById(tenantId, paymentId)).toMatchObject({ amountCents: 12_000 });
    expect(await basis.read({ tenantId, workspaceId, billId })).toMatchObject({
      grossMinor: 50_000,
    });
  });
});
