import { randomUUID } from "node:crypto";
import { VIETNAMESE_ACCOUNTING_PROFILE_VERSION } from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, ValidationError } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { VietnamesePeriodReportService } from "../application/services/vietnamese-period-report.service";
import { approvedOpeningBalanceEntryId } from "../domain/opening-balances";
import { PrismaAccountingLedgerTransaction } from "../infrastructure/adapters/prisma-accounting-ledger-transaction";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
} from "../infrastructure/adapters/prisma-accounting-repository.adapter";
import { PrismaVietnamesePeriodReportSource } from "../infrastructure/adapters/prisma-vietnamese-period-report-source";

const database = process.env.ACCOUNTING_PERIOD_REPORT_TEST_DATABASE_URL;
const context = { tenantId: randomUUID(), legalEntityId: randomUUID(), userId: randomUUID() };
const close = new Date("2026-12-01T04:30:00Z");
const periodId = randomUUID();

describe.skipIf(!database)("closed Vietnamese period export against PostgreSQL", () => {
  let prisma: PrismaService;
  let service: VietnamesePeriodReportService;
  let ledger: PrismaAccountingLedgerTransaction;
  let source: PrismaVietnamesePeriodReportSource;

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      url.searchParams.has("host") ||
      !/^\/corely_period_report_test(?:_\w+)?$/.test(url.pathname)
    ) {
      throw new Error(
        "ACCOUNTING_PERIOD_REPORT_TEST_DATABASE_URL must point to a dedicated local test database"
      );
    }
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
    await prisma.$connect();
    ledger = new PrismaAccountingLedgerTransaction(prisma, new PrismaUnitOfWork(prisma));
    source = new PrismaVietnamesePeriodReportSource(prisma);
    service = new VietnamesePeriodReportService(
      ledger,
      new PrismaAccountingSettingsRepository(prisma),
      new PrismaAccountingPeriodRepository(prisma),
      source,
      new PrismaExtKvAdapter(prisma),
      new PrismaAuditAdapter(prisma),
      new FixedClock(close)
    );
  });

  afterAll(async () => {
    const where = { tenantId: context.tenantId };
    if (prisma) {
      await prisma.extKv.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.journalEntry.deleteMany({ where });
      await prisma.ledgerAccount.deleteMany({ where });
      await prisma.accountingPeriod.deleteMany({ where });
      await prisma.accountingSettings.deleteMany({ where });
      await prisma.onModuleDestroy();
    }
    vi.unstubAllEnvs();
  });

  it("preserves reviewed export bytes after reopening and denies access across legal entities", async () => {
    const { tenantId, userId, legalEntityId } = context;
    await prisma.accountingSettings.create({
      data: {
        tenantId,
        baseCurrency: "VND",
        periodLockingEnabled: true,
        fiscalYearStartMonthDay: "01-01",
        entryNumberPrefix: "JE",
        reportingProfile: {
          legalEntityId,
          profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
          fiscalYear: 2026,
          jurisdiction: "VN",
          regime: "TT133",
          confirmedAt: close.toISOString(),
          confirmedBy: userId,
        },
      },
    });
    await prisma.accountingPeriod.create({
      data: {
        id: periodId,
        tenantId,
        name: "11/2026",
        fiscalYearId: "2026",
        startDate: new Date("2026-11-01T00:00:00Z"),
        endDate: new Date("2026-11-30T00:00:00Z"),
        closedAt: close,
        closedBy: userId,
        status: "Closed",
      },
    });
    const cash = await prisma.ledgerAccount.create({
      data: {
        tenantId,
        code: "1121",
        name: "Ngân hàng",
        type: "Asset",
      },
    });
    const equity = await prisma.ledgerAccount.create({
      data: {
        tenantId,
        code: "4111",
        name: "Vốn góp",
        type: "Equity",
      },
    });
    const openingId = approvedOpeningBalanceEntryId(tenantId, legalEntityId, 2026);
    const opening = await prisma.journalEntry.create({
      data: {
        id: openingId,
        tenantId,
        postingDate: new Date("2026-11-20T00:00:00Z"),
        createdBy: userId,
        postedBy: userId,
        entryNumber: openingId,
        status: "Posted",
        memo: "Opening balances",
        sourceType: "Migration",
        sourceId: "opening-import",
      },
    });
    await prisma.journalLine.createMany({
      data: [
        {
          tenantId,
          journalEntryId: opening.id,
          ledgerAccountId: cash.id,
          currency: "VND",
          direction: "Debit",
          amountCents: 0,
          amountMinor: 2_500_000_001,
        },
        {
          tenantId,
          journalEntryId: opening.id,
          ledgerAccountId: equity.id,
          currency: "VND",
          direction: "Credit",
          amountCents: 0,
          amountMinor: 2_500_000_001,
        },
      ],
    });
    const contribution = await prisma.journalEntry.create({
      data: {
        tenantId,
        postingDate: new Date("2026-11-13T00:00:00Z"),
        createdBy: userId,
        postedBy: userId,
        entryNumber: "JE000002",
        status: "Posted",
        memo: "Capital contribution",
        sourceType: "Migration",
        lines: {
          create: [
            {
              tenantId,
              ledgerAccountId: cash.id,
              currency: "VND",
              direction: "Debit",
              amountCents: 12_345,
            },
            {
              tenantId,
              ledgerAccountId: equity.id,
              currency: "VND",
              direction: "Credit",
              amountCents: 12_345,
            },
          ],
        },
      },
    });

    await expect(
      service.get(periodId, { ...context, legalEntityId: randomUUID() })
    ).rejects.toThrow(/legal entity/);
    const lock = vi.spyOn(ledger, "withLedger");
    const query = source.readLines.bind(source);
    const updateSnapshotData = (status: "Open" | "Closed", amountCents: number) =>
      prisma.$transaction([
        prisma.accountingPeriod.update({
          where: { id: periodId },
          data: { status, closedAt: status === "Closed" ? close : null },
        }),
        prisma.journalLine.updateMany({
          where: { journalEntryId: contribution.id },
          data: { amountCents },
        }),
      ]);
    vi.spyOn(source, "readLines").mockImplementationOnce(async (...args) => {
      await updateSnapshotData("Open", 54_321);
      return query(...args);
    });
    const review = await service.get(periodId, context);
    await updateSnapshotData("Closed", 12_345);
    expect(lock).not.toHaveBeenCalled();
    lock.mockRestore();
    expect(
      review.report?.trialBalance.find(({ accountCode }) => accountCode === "1121")
    ).toMatchObject({
      openingDebit: "2500000001",
      periodDebit: "12345",
      closingDebit: "2500012346",
    });
    expect(
      review.report?.journal.filter(({ entryId }) => entryId === contribution.id)
    ).toMatchObject([{ amount: "12345" }, { amount: "12345" }]);
    const request = {
      accountantConfirmed: true as const,
      reviewedReportHash: review.reportHash!,
      reviewedCloseAt: close.toISOString(),
      disclosures: [
        {
          topic: "ACCOUNTING_POLICIES" as const,
          notes: "Reviewed opening balances for the synthetic service company.",
        },
      ],
    };
    const [exported, retried] = await Promise.all([
      service.create(periodId, request, context),
      service.create(periodId, request, context),
    ]);
    expect(exported).toEqual(retried);
    await expect(prisma.auditLog.count({ where: { tenantId, entityId: periodId } })).resolves.toBe(
      1
    );
    await expect(
      prisma.extKv.count({ where: { tenantId, key: exported.metadata.id } })
    ).resolves.toBe(2);
    vi.spyOn(source, "readLines").mockRejectedValueOnce(
      new ValidationError("Report exceeds the pilot line limit")
    );
    const unavailable = await service.get(periodId, context);
    expect(unavailable).toMatchObject({
      report: null,
      reportUnavailable: true,
      exports: [exported.metadata],
    });
    await prisma.accountingPeriod.update({
      where: { id: periodId },
      data: { status: "Open", closedAt: null, closedBy: null },
    });
    await expect(service.create(periodId, request, context)).rejects.toThrow(
      /reviewed close has changed/
    );
    const afterReopen = await service.get(periodId, context);
    expect(afterReopen.report).toBeNull();
    expect(afterReopen.exports).toEqual([exported.metadata]);
    const restored = await service.download(periodId, exported.metadata.id, context);
    expect(JSON.stringify(restored)).toBe(JSON.stringify(exported));
    await expect(
      service.download(periodId, exported.metadata.id, { ...context, legalEntityId: randomUUID() })
    ).rejects.toThrow(/not found/);
  });
});
