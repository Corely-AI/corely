import { randomUUID } from "node:crypto";
import { TaxFilingItemsListQuerySchema } from "@corely/contracts";
import { PrismaOutboxAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { type OutboxPort, type UnitOfWorkPort } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { FilingExpenseQuery } from "../../expenses/public";
import { FilingInvoiceQuery } from "../../invoices/public";
import { TaxElsterGatewayPort } from "../application/ports/tax-elster-gateway.port";
import { TaxCapabilitiesService } from "../application/services/tax-capabilities.service";
import { GetTaxFilingDetailUseCase } from "../application/use-cases/get-tax-filing-detail.use-case";
import { ListTaxFilingItemsUseCase } from "../application/use-cases/list-tax-filing-items.use-case";
import { RecalculateTaxFilingUseCase } from "../application/use-cases/recalculate-tax-filing.use-case";
import { TaxEricJobRepoPort, TaxProfileRepoPort, TaxReportSectionRepoPort } from "../domain/ports";
import { PrismaSourceTaxSnapshotWriter } from "../infrastructure/prisma/prisma-source-tax-snapshot-writer.adapter";
import { PrismaTaxReportRepoAdapter } from "../infrastructure/prisma/prisma-tax-report-repo.adapter";
import { PrismaTaxSnapshotRepoAdapter } from "../infrastructure/prisma/prisma-tax-snapshot-repo.adapter";

const database = process.env.INVOICE_TEST_DATABASE_URL;
const enabled = Boolean(
  database && /^postgres(?:ql)?:\/\/[^/]+\/corely_invoice_test_[a-z0-9_]+(?:\?.*)?$/.test(database)
);

describe.skipIf(!enabled)("legacy filing recalculation in PostgreSQL", () => {
  const documentDate = new Date("2026-11-28T00:00:00Z");
  const paidAt = new Date("2026-11-30T10:00:00Z");
  const workspaceIds: string[] = [];
  let prisma: PrismaService;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    try {
      if (prisma) {
        const where = { tenantId: { in: workspaceIds } };
        await prisma.$transaction([
          prisma.outboxEvent.deleteMany({ where }),
          prisma.taxSnapshot.deleteMany({ where }),
          prisma.taxReport.deleteMany({ where }),
          prisma.expense.deleteMany({ where }),
          prisma.invoice.deleteMany({ where }),
        ]);
      }
    } finally {
      await prisma?.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  });

  async function createReport(type: "VAT_ADVANCE" | "INCOME_TAX") {
    const workspaceId = randomUUID();
    workspaceIds.push(workspaceId);
    const filing = await prisma.taxReport.create({
      data: {
        tenantId: workspaceId,
        type,
        group: type === "VAT_ADVANCE" ? "ADVANCE_VAT" : "ANNUAL_REPORT",
        periodLabel: type === "VAT_ADVANCE" ? "November 2026" : "2026",
        periodStart: new Date(type === "VAT_ADVANCE" ? "2026-11-01" : "2026-01-01"),
        periodEnd: new Date(type === "VAT_ADVANCE" ? "2026-12-01" : "2026-12-31"),
        dueDate: new Date("2027-01-10"),
        currency: "EUR",
        status: "OPEN",
      },
    });
    return { filing, ctx: { tenantId: randomUUID(), workspaceId } };
  }

  function createInvoice(workspaceId: string, currency: string, net: number, tax: number) {
    const storageLimit = 2_147_483_647;
    return prisma.invoice.create({
      data: {
        tenantId: workspaceId,
        customerPartyId: randomUUID(),
        status: "PAID",
        currency,
        issuedAt: documentDate,
        invoiceDate: documentDate,
        taxSnapshot: {
          subtotalAmountCents: net,
          taxTotalAmountCents: tax,
          totalAmountCents: net + tax,
        },
        lines: {
          create: {
            description: "Synthetic service",
            qty: 1,
            unitPriceCents: net <= storageLimit ? net : 0,
            unitPriceMinor: net > storageLimit ? net : undefined,
          },
        },
        payments: {
          create: {
            paidAt,
            amountCents: net + tax <= storageLimit ? net + tax : 0,
            amountMinor: net + tax > storageLimit ? net + tax : undefined,
          },
        },
      },
    });
  }

  function createExpense(workspaceId: string, currency: string) {
    return prisma.expense.create({
      data: {
        tenantId: workspaceId,
        status: "APPROVED",
        expenseDate: documentDate,
        category: "Office",
        currency,
        totalAmountCents: 2_380,
        taxAmountCents: 380,
      },
    });
  }

  function makeUseCases(
    outbox: OutboxPort = new PrismaOutboxAdapter(prisma),
    transactions: UnitOfWorkPort = new PrismaUnitOfWork(prisma)
  ) {
    const reports = new PrismaTaxReportRepoAdapter(prisma);
    const snapshotRepo = new PrismaTaxSnapshotRepoAdapter(prisma);
    const taxProfile = mock<TaxProfileRepoPort>();
    taxProfile.getActive.mockResolvedValue(null);
    const capabilities = mock<TaxCapabilitiesService>();
    capabilities.getCapabilities.mockResolvedValue({ paymentsEnabled: false });
    const sections = mock<TaxReportSectionRepoPort>();
    sections.findByReportAndSection.mockResolvedValue(null);
    const jobs = mock<TaxEricJobRepoPort>();
    jobs.listByReport.mockResolvedValue([]);
    const gateway = mock<TaxElsterGatewayPort>();
    gateway.getConnectionStatus.mockReturnValue("notConfigured");
    const detail = new GetTaxFilingDetailUseCase(
      reports,
      snapshotRepo,
      taxProfile,
      capabilities,
      sections,
      jobs,
      gateway
    );
    return {
      recalculate: new RecalculateTaxFilingUseCase(
        reports,
        detail,
        new FilingExpenseQuery(prisma),
        new FilingInvoiceQuery(prisma),
        new PrismaSourceTaxSnapshotWriter(prisma),
        outbox,
        transactions
      ),
      items: new ListTaxFilingItemsUseCase(reports, snapshotRepo),
    };
  }

  it.each(["VAT_ADVANCE", "INCOME_TAX"] as const)(
    "recalculates %s in EUR with a wide VND invoice and VND expense present",
    async (type) => {
      const { filing, ctx } = await createReport(type);
      const [eurInvoice, vndInvoice, eurExpense, vndExpense] = await Promise.all([
        createInvoice(ctx.workspaceId, "eur", 10_000, 1_900),
        createInvoice(ctx.workspaceId, "VND", 2_500_000_001, 200_000_000),
        createExpense(ctx.workspaceId, "EUR"),
        createExpense(ctx.workspaceId, "VND"),
      ]);
      await new PrismaSourceTaxSnapshotWriter(prisma).upsert({
        tenantId: ctx.workspaceId,
        sourceType: "EXPENSE",
        sourceId: vndExpense.id,
        calculatedAt: documentDate,
        currency: "VND",
        subtotalAmountCents: 2_000,
        taxTotalAmountCents: 380,
        totalAmountCents: 2_380,
      });

      const { recalculate, items } = makeUseCases();
      await expect(recalculate.execute(filing.id, ctx)).resolves.toMatchObject({
        ok: true,
        value: {
          filing: {
            totals: {
              currency: "EUR",
              salesNetCents: 10_000,
              purchaseNetCents: 2_000,
              vatCollectedCents: 1_900,
              vatPaidCents: 380,
              salesCount: 1,
              purchaseCount: 1,
              lastRecalculatedAt: expect.any(String),
            },
          },
        },
      });
      await expect(
        items.execute({ filingId: filing.id, query: TaxFilingItemsListQuerySchema.parse({}) }, ctx)
      ).resolves.toMatchObject({
        ok: true,
        value: {
          items: expect.arrayContaining([
            expect.objectContaining({ sourceId: eurInvoice.id }),
            expect.objectContaining({ sourceId: eurExpense.id }),
          ]),
          pageInfo: { total: 2 },
        },
      });
      const snapshots = await prisma.taxSnapshot.findMany({ where: { tenantId: ctx.workspaceId } });
      expect(snapshots.map((snapshot) => snapshot.sourceId).sort()).toEqual(
        [eurExpense.id, eurInvoice.id, vndExpense.id].sort()
      );
      expect(snapshots.find(({ sourceId }) => sourceId === eurInvoice.id)?.calculatedAt).toEqual(
        type === "INCOME_TAX" ? paidAt : documentDate
      );
      const retained = await prisma.invoice.findUniqueOrThrow({
        where: { id: vndInvoice.id },
        include: { lines: true },
      });
      expect(retained.lines[0].unitPriceMinor?.toString()).toBe("2500000001");
      await expect(
        prisma.outboxEvent.count({ where: { tenantId: ctx.workspaceId } })
      ).resolves.toBe(1);
    }
  );

  it("identifies a historical oversized EUR source before writing any snapshots", async () => {
    const { filing, ctx } = await createReport("VAT_ADVANCE");
    await createExpense(ctx.workspaceId, "EUR");
    const invoice = await prisma.invoice.create({
      data: {
        tenantId: ctx.workspaceId,
        customerPartyId: randomUUID(),
        status: "ISSUED",
        currency: "EUR",
        issuedAt: documentDate,
        invoiceDate: documentDate,
        lines: {
          create: { description: "Legacy service", qty: 2, unitPriceCents: 1_250_000_000 },
        },
      },
    });

    const { recalculate } = makeUseCases();
    await expect(recalculate.execute(filing.id, ctx)).resolves.toMatchObject({
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        details: { sourceType: "INVOICE", sourceId: invoice.id },
      },
    });
    await expect(prisma.taxSnapshot.count({ where: { tenantId: ctx.workspaceId } })).resolves.toBe(
      0
    );
    await expect(prisma.outboxEvent.count({ where: { tenantId: ctx.workspaceId } })).resolves.toBe(
      0
    );
  });

  it("rolls back snapshots, filing status and event together when enqueue fails", async () => {
    const { filing, ctx } = await createReport("VAT_ADVANCE");
    await Promise.all([
      createInvoice(ctx.workspaceId, "EUR", 10_000, 1_900),
      createExpense(ctx.workspaceId, "EUR"),
    ]);
    const persistedOutbox = new PrismaOutboxAdapter(prisma);
    const { recalculate } = makeUseCases({
      async enqueue(event, tx) {
        await persistedOutbox.enqueue(event, tx);
        throw new Error("Synthetic outbox failure");
      },
    });

    await expect(recalculate.execute(filing.id, ctx)).rejects.toThrow("Synthetic outbox failure");
    await expect(prisma.taxSnapshot.count({ where: { tenantId: ctx.workspaceId } })).resolves.toBe(
      0
    );
    await expect(prisma.outboxEvent.count({ where: { tenantId: ctx.workspaceId } })).resolves.toBe(
      0
    );
    const retained = await prisma.taxReport.findUniqueOrThrow({ where: { id: filing.id } });
    expect(retained.meta).toBeNull();
  });

  it("recalculates a large filing and preserves the identity and breakdown of prior evidence", async () => {
    const { filing, ctx } = await createReport("VAT_ADVANCE");
    const count = 2_501;
    const expenseIds = Array.from({ length: count }, () => randomUUID());
    await prisma.expense.createMany({
      data: expenseIds.map((id) => ({
        id,
        tenantId: ctx.workspaceId,
        status: "APPROVED",
        expenseDate: documentDate,
        category: "Office",
        currency: "EUR",
        totalAmountCents: 2_380,
        taxAmountCents: 380,
      })),
    });
    const existing = await prisma.taxSnapshot.create({
      data: {
        tenantId: ctx.workspaceId,
        sourceType: "EXPENSE",
        sourceId: expenseIds[0],
        jurisdiction: "DE",
        regime: "STANDARD_VAT",
        roundingMode: "PER_LINE",
        currency: "EUR",
        calculatedAt: documentDate,
        breakdownJson: '{"evidence":"Original calculation"}',
        subtotalAmountCents: 1,
        taxTotalAmountCents: 0,
        totalAmountCents: 1,
        version: 3,
      },
    });

    const { recalculate } = makeUseCases();
    await expect(recalculate.execute(filing.id, ctx)).resolves.toMatchObject({
      ok: true,
      value: { filing: { totals: { purchaseCount: count, purchaseNetCents: count * 2_000 } } },
    });
    const where = { tenantId: ctx.workspaceId };
    await expect(prisma.taxSnapshot.count({ where })).resolves.toBe(count);
    await expect(prisma.outboxEvent.count({ where })).resolves.toBe(1);
    await expect(
      prisma.taxSnapshot.findUnique({ where: { id: existing.id } })
    ).resolves.toMatchObject({
      version: 3,
      breakdownJson: existing.breakdownJson,
      roundingMode: "PER_LINE",
      createdAt: existing.createdAt,
      subtotalAmountCents: 2_000,
      taxTotalAmountCents: 380,
      totalAmountCents: 2_380,
    });
  }, 30_000);

  it("preserves a concurrent filing edit and writes no stale snapshots or outbox event", async () => {
    const { filing, ctx } = await createReport("VAT_ADVANCE");
    await createInvoice(ctx.workspaceId, "EUR", 10_000, 1_900);
    const concurrentMeta = { notes: "Another user updated the filing" };
    const transactions = new PrismaUnitOfWork(prisma);
    const { recalculate } = makeUseCases(undefined, {
      async withinTransaction(callback) {
        await prisma.taxReport.update({
          where: { id: filing.id },
          data: { meta: concurrentMeta, updatedAt: new Date(filing.updatedAt.getTime() + 1_000) },
        });
        return transactions.withinTransaction(callback);
      },
    });

    await expect(recalculate.execute(filing.id, ctx)).resolves.toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    await expect(prisma.taxSnapshot.count({ where: { tenantId: ctx.workspaceId } })).resolves.toBe(
      0
    );
    await expect(prisma.outboxEvent.count({ where: { tenantId: ctx.workspaceId } })).resolves.toBe(
      0
    );
    const retained = await prisma.taxReport.findUniqueOrThrow({ where: { id: filing.id } });
    expect(retained.meta).toEqual(concurrentMeta);
  });
});
