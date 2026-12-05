import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FilingInvoiceQuery } from "../../invoices/public";
import { PrismaSourceTaxSnapshotWriter } from "../infrastructure/prisma/prisma-source-tax-snapshot-writer.adapter";
import { PrismaTaxSnapshotRepoAdapter } from "../infrastructure/prisma/prisma-tax-snapshot-repo.adapter";
import { PrismaTaxSummaryQueryAdapter } from "../infrastructure/prisma/prisma-tax-summary-query.adapter";
import { PrismaVatPeriodQueryAdapter } from "../infrastructure/prisma/prisma-vat-period-query.adapter";
import { TaxSnapshotEurSourceAdapter } from "../infrastructure/reports/tax-snapshot-eur-source.adapter";

const url = process.env.INVOICE_TEST_DATABASE_URL;
const enabled = Boolean(
  url && /^postgres(?:ql)?:\/\/[^/]+\/corely_invoice_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
);

describe.skipIf(!enabled)("legacy EUR tax totals in PostgreSQL", { timeout: 30_000 }, () => {
  const workspaceId = randomUUID();
  const otherWorkspaceId = randomUUID();
  const issuedAt = new Date("2026-11-28T10:00:00Z");
  const paidAt = new Date("2026-11-30T10:00:00Z");
  const start = new Date("2026-11-01T00:00:00Z");
  const end = new Date("2026-12-01T00:00:00Z");
  let prisma: PrismaService;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url);
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$transaction([
        prisma.taxSnapshot.deleteMany({ where: { tenantId: workspaceId } }),
        prisma.expense.deleteMany({ where: { tenantId: workspaceId } }),
        prisma.invoice.deleteMany({ where: { tenantId: { in: [workspaceId, otherWorkspaceId] } } }),
      ]);
      await prisma.$disconnect();
    }
    vi.unstubAllEnvs();
  });

  it("keeps VND out of summary, accrual, cash and EÜR totals while reading expanded values", async () => {
    const fixtures = [
      { currency: "eur", price: 10_000, tax: 1_900, payment: 5_950, expanded: false },
      { currency: "EUR", price: 20_000, tax: 3_800, payment: 11_900, expanded: true },
      {
        currency: "VND",
        price: 2_500_000_001,
        tax: 200_000_000,
        payment: 2_700_000_001,
        expanded: true,
      },
      {
        currency: "EUR",
        price: 250_000,
        tax: 47_500,
        payment: 297_500,
        expanded: false,
        tenantId: otherWorkspaceId,
      },
    ];
    const [legacy, expanded, vietnamese] = await Promise.all(
      fixtures.map((fixture) =>
        prisma.invoice.create({
          data: {
            tenantId: fixture.tenantId ?? workspaceId,
            customerPartyId: randomUUID(),
            status: fixture.payment < fixture.price + fixture.tax ? "SENT" : "PAID",
            currency: fixture.currency,
            issuedAt,
            invoiceDate: issuedAt,
            taxSnapshot: {
              subtotalAmountCents: fixture.price,
              taxTotalAmountCents: fixture.tax,
              totalAmountCents: fixture.price + fixture.tax,
            },
            lines: {
              create: {
                description: "Synthetic service",
                qty: 1,
                unitPriceCents: fixture.expanded ? 0 : fixture.price,
                unitPriceMinor: fixture.expanded ? fixture.price : undefined,
              },
            },
            payments: {
              create: {
                amountCents: fixture.expanded ? 0 : fixture.payment,
                amountMinor: fixture.expanded ? fixture.payment : undefined,
                paidAt,
              },
            },
          },
          include: { payments: true },
        })
      )
    );
    await Promise.all(
      [
        { currency: "EUR", net: 200, tax: 38, category: "Office" },
        { currency: "VND", net: 900_000_000, tax: 72_000_000, category: "Fuel" },
      ].map(async ({ currency, net, tax, category }) => {
        const expense = await prisma.expense.create({
          data: {
            tenantId: workspaceId,
            status: "SUBMITTED",
            expenseDate: issuedAt,
            category,
            currency,
            totalAmountCents: net + tax,
            taxAmountCents: tax,
          },
        });
        await prisma.taxSnapshot.create({
          data: {
            tenantId: workspaceId,
            sourceType: "EXPENSE",
            sourceId: expense.id,
            jurisdiction: currency === "EUR" ? "DE" : "VN",
            regime: "STANDARD_VAT",
            roundingMode: "PER_LINE",
            currency,
            calculatedAt: issuedAt,
            breakdownJson: "{}",
            subtotalAmountCents: net,
            taxTotalAmountCents: tax,
            totalAmountCents: net + tax,
          },
        });
      })
    );

    await new PrismaSourceTaxSnapshotWriter(prisma).upsert({
      tenantId: workspaceId,
      sourceType: "INVOICE",
      sourceId: legacy.id,
      currency: "EUR",
      calculatedAt: issuedAt,
      subtotalAmountCents: 10_000,
      taxTotalAmountCents: 1_900,
      totalAmountCents: 11_900,
    });

    const summary = new PrismaTaxSummaryQueryAdapter(prisma);
    await expect(summary.getTotals(workspaceId)).resolves.toMatchObject({
      incomeTotalCents: 30_000,
      expensesTotalCents: 238,
      expenseItemsToReviewCount: 2,
    });

    const vat = new PrismaVatPeriodQueryAdapter(prisma);
    await expect(vat.getInputs(workspaceId, start, end, "SOLL")).resolves.toEqual({
      salesNetCents: 30_000,
      salesVatCents: 5_700,
      purchaseNetCents: 200,
      purchaseVatCents: 38,
    });
    await expect(vat.getInputs(workspaceId, start, end, "IST")).resolves.toEqual({
      salesNetCents: 15_000,
      salesVatCents: 2_850,
      purchaseNetCents: 200,
      purchaseVatCents: 38,
    });
    const accrual = await vat.getDetails(workspaceId, start, end, "SOLL");
    expect(accrual.sales.map((row) => row.sourceId).sort()).toEqual(
      [legacy.id, expanded.id].sort()
    );
    const cash = await vat.getDetails(workspaceId, start, end, "IST");
    expect(cash.sales.map((row) => row.sourceId).sort()).toEqual(
      [legacy.payments[0].id, expanded.payments[0].id].sort()
    );
    expect(cash.sales.map((row) => row.grossAmountCents).sort((a, b) => a - b)).toEqual([
      5_950, 11_900,
    ]);
    expect(cash.purchases).toMatchObject([{ currency: "EUR", grossAmountCents: 238 }]);

    const eur = new TaxSnapshotEurSourceAdapter(
      new PrismaTaxSnapshotRepoAdapter(prisma, new FilingInvoiceQuery(prisma))
    );
    await expect(eur.getEurTotals({ workspaceId, year: 2026, basis: "cash" })).resolves.toEqual({
      currency: "EUR",
      incomeByCategory: { "income.sales": 15_000 },
      expenseByCategory: { "expense.office": 200 },
    });
    await expect(summary.getTotals(otherWorkspaceId)).resolves.toMatchObject({
      incomeTotalCents: 250_000,
      expensesTotalCents: 0,
    });
    const retainedBill = await prisma.invoice.findUniqueOrThrow({
      where: { id: vietnamese.id },
      include: { lines: true, payments: true },
    });
    expect(retainedBill.currency).toBe("VND");
    expect(retainedBill.lines[0].unitPriceMinor?.toString()).toBe("2500000001");
    expect(retainedBill.payments[0].amountMinor?.toString()).toBe("2700000001");
  });
});
