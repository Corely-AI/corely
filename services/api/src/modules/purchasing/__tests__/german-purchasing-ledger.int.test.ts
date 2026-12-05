import { randomUUID } from "node:crypto";
import { GERMAN_ACCOUNTING_PROFILE_VERSION } from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, parseLocalDate, unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import type { AccountingApplication } from "../../accounting/application/accounting.application";
import { ClosePeriodUseCase } from "../../accounting/application/use-cases/close-period.usecase";
import { CreateJournalEntryUseCase } from "../../accounting/application/use-cases/create-journal-entry.usecase";
import { GetSetupStatusUseCase } from "../../accounting/application/use-cases/get-setup-status.usecase";
import { PostJournalEntryUseCase } from "../../accounting/application/use-cases/post-journal-entry.usecase";
import { ReopenPeriodUseCase } from "../../accounting/application/use-cases/reopen-period.usecase";
import { ReverseJournalEntryUseCase } from "../../accounting/application/use-cases/reverse-journal-entry.usecase";
import { SetupAccountingUseCase } from "../../accounting/application/use-cases/setup-accounting.usecase";
import { PrismaAccountingLedgerTransaction } from "../../accounting/infrastructure/adapters/prisma-accounting-ledger-transaction";
import { PrismaAccountingSetupRepository } from "../../accounting/infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../../accounting/infrastructure/adapters/prisma-accounting-repository.adapter";
import { PostVendorBillUseCase } from "../application/use-cases/post-vendor-bill.usecase";
import type { VendorBillDeps } from "../application/use-cases/purchasing-bill.deps";
import type { PaymentDeps } from "../application/use-cases/purchasing-payment.deps";
import { RecordBillPaymentUseCase } from "../application/use-cases/record-bill-payment.usecase";
import { ReverseBillPaymentUseCase } from "../application/use-cases/reverse-bill-payment.usecase";
import { VoidVendorBillUseCase } from "../application/use-cases/void-vendor-bill.usecase";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { PurchasingSettingsAggregate } from "../domain/settings.aggregate";
import { PrismaBillPaymentRepository } from "../infrastructure/adapters/prisma-bill-payment-repository.adapter";
import { PrismaPurchasingSettingsRepository } from "../infrastructure/adapters/prisma-settings-repository.adapter";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";

const database = process.env.VENDOR_BILL_POSTING_TEST_DATABASE_URL;
const tenantId = randomUUID();
const workspaceId = randomUUID();
const userId = randomUUID();
const legalEntityId = randomUUID();
const now = new Date("2026-12-01T09:00:00Z");
const clock = new FixedClock(now);
const ids = { newId: randomUUID };
const context = { tenantId, workspaceId, userId };

describe.skipIf(!database)("German purchasing ledger with PostgreSQL", () => {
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
  }, 30_000);

  afterAll(async () => {
    const where = { tenantId };
    if (prisma) {
      await prisma.idempotencyKey.deleteMany({
        where: { OR: [where, { key: { contains: tenantId } }] },
      });
      await prisma.auditLog.deleteMany({ where });
      await prisma.vendorBill.deleteMany({ where });
      await prisma.purchasingSettings.deleteMany({ where });
      await prisma.journalEntry.deleteMany({ where });
      await prisma.ledgerAccount.deleteMany({ where });
      await prisma.accountingPeriod.deleteMany({ where });
      await prisma.accountingSettings.deleteMany({ where });
      await prisma.onModuleDestroy();
    }
    vi.unstubAllEnvs();
  });

  it("posts, pays, reverses payments and corrects German bills atomically", async () => {
    const uow = new PrismaUnitOfWork(prisma);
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
          baseCurrency: "EUR",
          fiscalYearStartMonthDay: "01-01",
          periodLockingEnabled: true,
          entryNumberPrefix: "JE",
          template: "minimal",
          germanProfile: {
            legalEntityId,
            fiscalYear: 2026,
            profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
            accountantConfirmed: true,
          },
        },
        accountingContext
      )
    );
    const account = async (code: string) =>
      (await prisma.ledgerAccount.findFirstOrThrow({ where: { tenantId, code } })).id;

    const settingsRepo = new PrismaPurchasingSettingsRepository(prisma);
    const settings = PurchasingSettingsAggregate.createDefault({ id: randomUUID(), tenantId, now });
    settings.updateSettings(
      {
        defaultAccountsPayableAccountId: await account("1600"),
        defaultExpenseAccountId: await account("4900"),
        defaultBankAccountId: await account("1200"),
      },
      now
    );
    await settingsRepo.save(settings);

    const accounting = {
      getSetupStatus: new GetSetupStatusUseCase(accountingDeps),
      createJournalEntry: new CreateJournalEntryUseCase(accountingDeps),
      postJournalEntry: new PostJournalEntryUseCase(accountingDeps),
      reverseJournalEntry: new ReverseJournalEntryUseCase(accountingDeps),
    } as unknown as AccountingApplication;
    const workspaces = {
      getWorkspaceByIdWithLegalEntity: async (tenant: string, workspace: string) =>
        tenant === tenantId && workspace === workspaceId
          ? {
              id: workspaceId,
              tenantId,
              legalEntityId,
              name: "German purchasing fixture",
              createdAt: now,
              updatedAt: now,
              onboardingStatus: "DONE" as const,
              legalEntity: {
                id: legalEntityId,
                tenantId,
                legalName: "Linden Beratung GmbH",
                kind: "COMPANY" as const,
                countryCode: "DE",
                currency: "EUR",
                createdAt: now,
                updatedAt: now,
              },
            }
          : null,
    } as unknown as NonNullable<VendorBillDeps["workspaces"]>;
    const billRepo = new PrismaVendorBillRepository(prisma);
    const paymentRepo = new PrismaBillPaymentRepository(prisma);
    const audit = new PrismaAuditAdapter(prisma);
    const shared = {
      logger: new NoopLogger(),
      settingsRepo,
      idGenerator: ids,
      clock,
      idempotency: new PrismaIdempotencyStorageAdapter(prisma),
      accounting,
      audit,
      workspaces,
      unitOfWork: uow,
    };
    const billDeps = {
      ...shared,
      repo: billRepo,
      mappingRepo: { findBySupplierCategory: async () => null },
      supplierQuery: {},
    } as unknown as VendorBillDeps;
    const paymentDeps = { ...shared, billRepo, paymentRepo } as unknown as PaymentDeps;
    const post = new PostVendorBillUseCase(billDeps);
    const pay = new RecordBillPaymentUseCase(paymentDeps);
    const voidBill = new VoidVendorBillUseCase(billDeps);
    const reversePayment = new ReverseBillPaymentUseCase(paymentDeps);

    const createBill = async (billNumber: string, billDate: string) => {
      const bill = VendorBillAggregate.createDraft({
        id: randomUUID(),
        tenantId,
        workspaceId,
        currency: "EUR",
        billNumber,
        supplierPartyId: randomUUID(),
        billDate: parseLocalDate(billDate),
        dueDate: parseLocalDate("2026-12-31"),
        lineItems: [
          { id: randomUUID(), description: "Beratung", quantity: 1, unitCostCents: 11_900 },
        ],
        now,
      });
      bill.approve(now, now);
      await billRepo.create(tenantId, bill);
      return bill;
    };
    const journals = () => prisma.journalEntry.count({ where: { tenantId } });

    // A bill dated in a closed month leaves no draft behind and can be posted after reopening.
    const november = await accountingDeps.periodRepo.findPeriodContainingDate(
      tenantId,
      "2026-11-20"
    );
    const closed = unwrap(
      await new ClosePeriodUseCase(accountingDeps).execute(
        { periodId: november!.id, reason: "Closed fixture month" },
        accountingContext
      )
    );
    const novemberBill = await createBill("DE-NOV-1", "2026-11-20");
    expect(await post.execute({ vendorBillId: novemberBill.id }, context)).toMatchObject({
      error: { message: "The posting period is closed." },
    });
    expect(await journals()).toBe(0);
    expect((await billRepo.findById(tenantId, novemberBill.id, workspaceId))?.status).toBe(
      "APPROVED"
    );
    unwrap(
      await new ReopenPeriodUseCase(accountingDeps).execute(
        {
          periodId: november!.id,
          confirmation: true,
          reason: "Reopened to post a late supplier bill",
          expectedClosedAt: closed.period.closedAt!,
        },
        accountingContext
      )
    );
    const posted = unwrap(await post.execute({ vendorBillId: novemberBill.id }, context));
    expect(posted.vendorBill.status).toBe("POSTED");
    expect(await journals()).toBe(1);

    // A failed payment persistence step rolls back its journal, so a retry posts exactly once.
    const payment = {
      vendorBillId: novemberBill.id,
      amountCents: 5_000,
      currency: "EUR",
      paymentDate: "2026-11-25",
      method: "BANK_TRANSFER" as const,
      idempotencyKey: "de-payment-1",
    };
    const failAudit = vi
      .spyOn(audit, "log")
      .mockRejectedValueOnce(new Error("Fixture payment audit failure"));
    await expect(pay.execute(payment, context)).rejects.toThrow(/audit failure/);
    failAudit.mockRestore();
    expect(await journals()).toBe(1);
    expect(await paymentRepo.listByBill(tenantId, novemberBill.id)).toHaveLength(0);
    const paid = unwrap(await pay.execute(payment, context));
    expect(unwrap(await pay.execute(payment, context))).toEqual(paid);
    expect(paid.vendorBill.status).toBe("PARTIALLY_PAID");
    expect(await journals()).toBe(2);

    // Purchasing owns the correction of a posted, unpaid bill: its journal is reversed.
    const decemberBill = await createBill("DE-DEC-1", "2026-12-01");
    const decemberPosted = unwrap(await post.execute({ vendorBillId: decemberBill.id }, context));
    expect(await voidBill.execute({ vendorBillId: decemberBill.id }, context)).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    const corrected = unwrap(
      await voidBill.execute(
        { vendorBillId: decemberBill.id, reason: "Supplier issued a credit note" },
        context
      )
    );
    expect(corrected.vendorBill.status).toBe("VOID");
    const original = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: decemberPosted.vendorBill.postedJournalEntryId! },
    });
    expect(original.reversedByEntryId).toBeTruthy();
    expect(await journals()).toBe(4);

    // A paid bill is corrected by reversing its payments first; Accounting cannot reverse them.
    const paymentId = paid.vendorBill.payments![0]!.id;
    const paymentJournalId = paid.vendorBill.payments![0]!.journalEntryId!;
    expect(
      await voidBill.execute(
        { vendorBillId: novemberBill.id, reason: "Supplier issued a credit note" },
        context
      )
    ).toMatchObject({
      error: { message: "Reverse the bill's payments before correcting the bill." },
    });
    expect(
      await new ReverseJournalEntryUseCase(accountingDeps).execute(
        { entryId: paymentJournalId, reversalDate: "2026-12-01", reversalMemo: "Direct" },
        accountingContext
      )
    ).toMatchObject({ error: { message: "This journal entry is managed by Purchasing." } });
    expect(await journals()).toBe(4);

    const reversal = {
      vendorBillId: novemberBill.id,
      paymentId,
      reason: "Payment was booked to the wrong bill",
      idempotencyKey: "de-payment-reversal-1",
    };
    // A reversal dated in a closed month, or a failed persistence step, leaves nothing behind.
    const closedAgain = unwrap(
      await new ClosePeriodUseCase(accountingDeps).execute(
        { periodId: november!.id, reason: "Closed fixture month again" },
        accountingContext
      )
    );
    expect(closedAgain.period.status).toBe("Closed");
    expect(
      await reversePayment.execute({ ...reversal, reversalDate: "2026-11-28" }, context)
    ).toMatchObject({ error: { message: "The posting period is closed." } });
    const failReversalAudit = vi
      .spyOn(audit, "log")
      .mockRejectedValueOnce(new Error("Fixture reversal audit failure"));
    await expect(reversePayment.execute(reversal, context)).rejects.toThrow(/audit failure/);
    failReversalAudit.mockRestore();
    expect(await journals()).toBe(4);
    expect(
      (await prisma.journalEntry.findUniqueOrThrow({ where: { id: paymentJournalId } }))
        .reversedByEntryId
    ).toBeNull();
    expect((await paymentRepo.findById(tenantId, paymentId))?.reversedAt).toBeNull();

    const reopened = unwrap(await reversePayment.execute(reversal, context));
    expect(unwrap(await reversePayment.execute(reversal, context))).toEqual(reopened);
    expect(reopened.vendorBill).toMatchObject({
      status: "POSTED",
      totals: { paidCents: 0, dueCents: 11_900 },
    });
    expect(reopened.vendorBill.payments).toEqual([
      expect.objectContaining({
        id: paymentId,
        reversalReason: "Payment was booked to the wrong bill",
        reversalJournalEntryId: expect.any(String),
        reversedAt: now.toISOString(),
      }),
    ]);
    expect(
      (await prisma.journalEntry.findUniqueOrThrow({ where: { id: paymentJournalId } }))
        .reversedByEntryId
    ).toBe(reopened.vendorBill.payments![0]!.reversalJournalEntryId);
    expect(await journals()).toBe(5);
    expect(
      await reversePayment.execute({ ...reversal, idempotencyKey: undefined }, context)
    ).toMatchObject({ error: { code: "CONFLICT" } });
    expect(
      await prisma.auditLog.count({
        where: { tenantId, action: "purchasing.bill.payment.reversed", entityId: novemberBill.id },
      })
    ).toBe(1);

    // With every payment reversed, the bill itself is corrected by reversal.
    const voided = unwrap(
      await voidBill.execute(
        { vendorBillId: novemberBill.id, reason: "Supplier issued a credit note" },
        context
      )
    );
    expect(voided.vendorBill.status).toBe("VOID");
    expect(
      (
        await prisma.journalEntry.findUniqueOrThrow({
          where: { id: posted.vendorBill.postedJournalEntryId! },
        })
      ).reversedByEntryId
    ).toBeTruthy();
    expect(await journals()).toBe(6);
  }, 60_000);
});
