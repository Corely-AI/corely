import type { CancelInvoiceUseCase } from "../application/use-cases/cancel-invoice/cancel-invoice.usecase";
import type { CreateInvoiceUseCase } from "../application/use-cases/create-invoice/create-invoice.usecase";
import type { CreateJournalEntryUseCase } from "../../accounting/application/use-cases/create-journal-entry.usecase";
import type { PrismaAuditAdapter, PrismaService } from "@corely/data";
import { unwrap, type UseCaseContext } from "@corely/kernel";
import type { CreateInvoiceInput, InvoiceDto } from "@corely/contracts";
import { expect, it, vi } from "vitest";
import type { InvoiceRepoPort } from "../application/ports/invoice-repository.port";
import type { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";

export async function assertFractionalStockInvoiceRules({
  draft,
  finalize,
  repo,
  prisma,
  ctx,
  lot,
}: {
  draft: (input?: Partial<CreateInvoiceInput>) => Promise<InvoiceDto>;
  finalize: FinalizeInvoiceUseCase;
  repo: Pick<InvoiceRepoPort, "findById">;
  prisma: PrismaService;
  ctx: UseCaseContext & { workspaceId: string };
  lot: { id: string; productId: string };
}) {
  const { tenantId, workspaceId } = ctx;
  const stockLine = {
    description: `Inventory line [product:${lot.productId}]`,
    qty: 0.5,
    unitPriceCents: 200,
  };
  const split = await draft({ lineItems: [stockLine, stockLine] });
  expect(await finalize.execute({ invoiceId: split.id }, ctx)).toMatchObject({
    error: { message: expect.stringContaining("whole number") },
  });
  expect(await repo.findById(workspaceId, split.id)).toMatchObject({ status: "DRAFT" });
  expect(await prisma.inventoryLot.findUnique({ where: { id: lot.id } })).toMatchObject({
    qtyOnHand: 5,
  });

  const hour = await prisma.catalogUom.create({
    data: { tenantId, workspaceId, code: "h", name: "Hour" },
  });
  const service = await prisma.catalogItem.create({
    data: {
      tenantId,
      workspaceId,
      code: "CONSULT",
      name: "Consulting",
      type: "SERVICE",
      defaultUomId: hour.id,
    },
  });
  const consulting = await draft({
    lineItems: [
      { description: `Consulting [product:${service.id}]`, qty: 1.5, unitPriceCents: 200 },
    ],
  });
  expect(unwrap(await finalize.execute({ invoiceId: consulting.id }, ctx)).invoice).toMatchObject({
    status: "ISSUED",
    totals: { subtotalCents: 300 },
  });
}

type StockFixture = {
  prisma: PrismaService;
  tenantId: string;
  workspaceId: string;
  clock: { now(): Date };
  draft: (input?: Partial<CreateInvoiceInput>) => Promise<InvoiceDto>;
  finalize: FinalizeInvoiceUseCase;
  repo: Pick<InvoiceRepoPort, "findById">;
  ctx: UseCaseContext & { workspaceId: string };
  createJournalEntry: CreateJournalEntryUseCase;
  audit: PrismaAuditAdapter;
  cancel: CancelInvoiceUseCase;
  create: CreateInvoiceUseCase;
  invoiceInput: CreateInvoiceInput;
};

export function registerInvoiceStockPostingTests(fixture: () => StockFixture) {
  it("commits configured stock and journal changes with the invoice and rolls them back together", async () => {
    const {
      prisma,
      tenantId,
      workspaceId,
      clock,
      draft,
      finalize,
      repo,
      ctx,
      createJournalEntry,
      audit,
      cancel,
      create,
      invoiceInput,
    } = fixture();
    await prisma.accountingSettings.create({
      data: { tenantId, baseCurrency: "EUR", fiscalYearStartMonthDay: "01-01" },
    });
    const accounts = await prisma.ledgerAccount.createManyAndReturn({
      data: [
        { tenantId, code: "1500", name: "Inventory", type: "Asset" },
        {
          tenantId,
          code: "5100",
          name: "Cost of goods",
          type: "Expense",
          systemAccountKey: "COGS",
        },
      ],
    });
    const lot = await prisma.inventoryLot.create({
      data: {
        tenantId,
        productId: "fixture-stock",
        lotNumber: "LOT-1",
        receivedDate: clock.now(),
        qtyReceived: 5,
        qtyOnHand: 5,
        unitCostCents: 100,
      },
    });
    await assertFractionalStockInvoiceRules({ draft, finalize, repo, prisma, ctx, lot });
    const first = await draft({
      lineItems: [
        { description: "Inventory line [product:fixture-stock]", qty: 2, unitPriceCents: 200 },
      ],
    });
    unwrap(
      await createJournalEntry.execute(
        {
          memo: "Manual invoice journal",
          postingDate: "2026-11-28",
          sourceType: "Invoice",
          sourceId: first.id,
          lines: accounts.map(({ id, type }) => ({
            ledgerAccountId: id,
            direction: type === "Asset" ? "Debit" : "Credit",
            amountCents: 50,
            currency: "EUR",
          })),
        },
        ctx
      )
    );
    const brokenAudit = vi
      .spyOn(audit, "log")
      .mockRejectedValueOnce(new Error("Synthetic audit failure"));
    try {
      await expect(finalize.execute({ invoiceId: first.id }, ctx)).rejects.toThrow(
        "Synthetic audit failure"
      );
      expect(await repo.findById(workspaceId, first.id)).toMatchObject({
        status: "DRAFT",
        revision: 0,
      });
      expect(await prisma.journalEntry.count({ where: { tenantId, sourceId: first.id } })).toBe(1);
      expect(await prisma.extKv.count({ where: { tenantId, key: first.id } })).toBe(0);
      expect(await prisma.inventoryLot.findUnique({ where: { id: lot.id } })).toMatchObject({
        qtyOnHand: 5,
      });

      const issued = unwrap(await finalize.execute({ invoiceId: first.id }, ctx)).invoice;
      expect(issued.status).toBe("ISSUED");
      expect(await prisma.journalEntry.count({ where: { tenantId, sourceId: first.id } })).toBe(2);
      expect(await prisma.inventoryLot.findUnique({ where: { id: lot.id } })).toMatchObject({
        qtyOnHand: 3,
      });
      expect(await cancel.execute({ invoiceId: first.id }, ctx)).toMatchObject({
        ok: false,
        error: { code: "CONFLICT", message: expect.stringContaining("recorded stock costs") },
      });
      // Older releases let a stock-backed invoice be canceled without reversing its journal.
      await prisma.invoice.update({ where: { id: first.id }, data: { status: "CANCELED" } });
      expect(
        await create.execute({ ...invoiceInput, correctsInvoiceId: first.id }, ctx)
      ).toMatchObject({
        ok: false,
        error: { code: "CONFLICT", message: expect.stringContaining("recorded stock costs") },
      });
      const legacyReplacement = await draft();
      await prisma.invoice.update({
        where: { id: legacyReplacement.id },
        data: { sourceType: "invoice_correction", sourceId: first.id },
      });
      expect(await finalize.execute({ invoiceId: legacyReplacement.id }, ctx)).toMatchObject({
        ok: false,
        error: { code: "CONFLICT", message: expect.stringContaining("recorded stock costs") },
      });
      expect(await repo.findById(workspaceId, legacyReplacement.id)).toMatchObject({
        status: "DRAFT",
        number: null,
      });
    } finally {
      brokenAudit.mockRestore();
    }
  });
}
