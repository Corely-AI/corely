import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  CreateInvoiceInputSchema,
  InvoiceDtoSchema,
  RecordPaymentInputSchema,
  type CreateInvoiceInput,
  type InvoiceDto,
} from "@corely/contracts";
import type { PrismaService } from "@corely/data";
import { unwrap, type UseCaseContext } from "@corely/kernel";
import { PrismaInvoicePdfModelAdapter } from "../../background/runtime/modules/invoices/infrastructure/pdf/prisma-invoice-pdf-model.adapter";
import type { TaxEngineService } from "../../tax/application/services/tax-engine.service";
import type { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";
import type { RecordPaymentUseCase } from "../application/use-cases/record-payment/record-payment.usecase";
import type { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";

type InvoiceVndMoneyFixture = {
  ctx: UseCaseContext & { workspaceId: string };
  draft(input: Partial<CreateInvoiceInput>): Promise<InvoiceDto>;
  finalize: FinalizeInvoiceUseCase;
  invoiceInput: CreateInvoiceInput;
  payment: RecordPaymentUseCase;
  prisma: PrismaService;
  repo: PrismaInvoiceRepoAdapter;
  taxEngine: TaxEngineService;
};

const serviceDate = "2026-11-28";
const invoiceDates = {
  invoiceDate: serviceDate,
  servicePeriod: { startDate: serviceDate, endDate: serviceDate },
};

function mockVndTaxCalculation(taxEngine: TaxEngineService, amount: number) {
  // Isolate whole-dong transport and persistence from jurisdiction rules.
  return vi.spyOn(taxEngine, "calculate").mockImplementationOnce(async (input) => {
    expect(input.currency).toBe("VND");
    expect(input.lines.map(({ netAmountCents }) => netAmountCents)).toEqual([amount]);
    return {
      packId: "fixture",
      subtotalAmountCents: amount,
      taxTotalAmountCents: 0,
      totalAmountCents: amount,
      roundingMode: "PER_LINE",
      lines: input.lines.map(({ id, netAmountCents }) => ({
        lineId: id,
        kind: "ZERO",
        rateBps: 0,
        netAmountCents,
        taxAmountCents: 0,
        grossAmountCents: netAmountCents,
      })),
      totalsByKind: {
        ZERO: { netAmountCents: amount, taxAmountCents: 0, grossAmountCents: amount },
      },
      flags: { needsReverseChargeNote: false, isSmallBusinessNoVatCharged: false },
    };
  });
}

export function registerInvoiceVndMoneyTests(getFixture: () => InvoiceVndMoneyFixture): void {
  it("keeps existing wide VND draft lines editable while new wide amounts are paused", async () => {
    const {
      ctx: { workspaceId },
      draft,
      repo,
    } = getFixture();
    const saved = await draft({
      currency: "VND",
      lineItems: [
        { description: "Previously stored service", qty: 1, unitPriceCents: 2_500_000_001 },
      ],
    });
    const editable = await repo.findById(workspaceId, saved.id);
    if (!editable) {
      throw new Error("Missing test draft");
    }
    const now = new Date("2026-11-29T10:00:00Z");
    const retained = { ...editable.lineItems[0], id: randomUUID() };
    const initiallyEnabled = process.env.CORELY_ENABLE_WIDE_MONEY;
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "");
    try {
      editable.updateHeader({ notes: "Draft notes reviewed" }, now);
      // The public editor can re-submit unchanged line data under regenerated IDs.
      editable.replaceLineItems([retained], now);
      await repo.save(workspaceId, editable, { expectedRevision: editable.revision });
      const current = await repo.findById(workspaceId, saved.id);
      expect(current).toMatchObject({ notes: "Draft notes reviewed", lineItems: [retained] });

      editable.replaceLineItems([retained, { ...retained, id: randomUUID() }], now);
      await expect(
        repo.save(workspaceId, editable, { expectedRevision: editable.revision })
      ).rejects.toThrow(/has not enabled/);
      expect(await repo.findById(workspaceId, saved.id)).toMatchObject({
        revision: current?.revision,
        lineItems: [retained],
      });
    } finally {
      vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", initiallyEnabled);
    }
  });

  it.each([12_345, 2_500_000_001])(
    "round-trips an issued invoice and payment for %d VND",
    async (amount) => {
      const { ctx, draft, finalize, invoiceInput, payment, prisma, repo, taxEngine } = getFixture();
      const { workspaceId } = ctx;
      const input = CreateInvoiceInputSchema.parse({
        ...invoiceInput,
        ...invoiceDates,
        currency: "VND",
        lineItems: [{ description: "Service", qty: 1, unitPriceCents: amount }],
      });
      const invoice = await draft(input);
      expect(InvoiceDtoSchema.parse(invoice).totals.subtotalCents).toBe(amount);

      const calculate = mockVndTaxCalculation(taxEngine, amount);
      try {
        const issued = unwrap(await finalize.execute({ invoiceId: invoice.id }, ctx)).invoice;
        expect(InvoiceDtoSchema.parse(issued)).toMatchObject({
          status: "ISSUED",
          currency: "VND",
          totals: { totalCents: amount, dueCents: amount },
        });
      } finally {
        calculate.mockRestore();
      }

      const paymentInput = RecordPaymentInputSchema.parse({
        invoiceId: invoice.id,
        amountCents: amount,
        idempotencyKey: randomUUID(),
      });
      const settled = unwrap(await payment.execute(paymentInput, ctx)).invoice;
      expect(InvoiceDtoSchema.parse(settled)).toMatchObject({
        status: "PAID",
        totals: { paidCents: amount, dueCents: 0 },
        payments: [{ amountCents: amount }],
      });
      const reloaded = await repo.findById(workspaceId, invoice.id);
      expect(reloaded).toMatchObject({
        currency: "VND",
        lineItems: [{ unitPriceCents: amount }],
        payments: [{ amountCents: amount }],
      });
      const stored = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoice.id },
        include: { lines: true, payments: true },
      });
      expect((stored.lines[0].unitPriceMinor ?? stored.lines[0].unitPriceCents).toString()).toBe(
        String(amount)
      );
      expect((stored.payments[0].amountMinor ?? stored.payments[0].amountCents).toString()).toBe(
        String(amount)
      );

      const pdf = await new PrismaInvoicePdfModelAdapter(prisma).getInvoicePdfModel(
        workspaceId,
        invoice.id
      );
      const formatted = new Intl.NumberFormat("vi-VN").format(amount) + " VND";
      expect(pdf).toMatchObject({
        items: [{ unitPrice: formatted, lineTotal: formatted }],
        totals: { subtotal: formatted, total: formatted },
      });
    }
  );

  it("records smaller settlements while wide writes are disabled without changing wide history", async () => {
    const { ctx, draft, finalize, payment, prisma, repo, taxEngine } = getFixture();
    const wideAmount = 2_500_000_001;
    const amount = 8_000_000_003;
    const invoice = await draft({
      ...invoiceDates,
      currency: "VND",
      lineItems: [{ description: "Service", qty: 1, unitPriceCents: amount }],
    });
    const calculate = mockVndTaxCalculation(taxEngine, amount);
    try {
      unwrap(await finalize.execute({ invoiceId: invoice.id }, ctx));
    } finally {
      calculate.mockRestore();
    }

    const invoiceId = invoice.id;
    const firstSettlement = { invoiceId, amountCents: wideAmount, paidAt: "2026-11-28T11:00:00Z" };
    const widePayment = { ...firstSettlement, idempotencyKey: randomUUID() };
    const wideCredit = { ...firstSettlement, creditReference: randomUUID() };
    unwrap(await payment.execute(widePayment, ctx));
    unwrap(await payment.execute(wideCredit, ctx));
    const previous = await repo.findById(ctx.workspaceId, invoiceId);
    const previousWideWrites = process.env.CORELY_ENABLE_WIDE_MONEY;
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    try {
      const rejectedPayment = { ...widePayment, idempotencyKey: randomUUID() };
      const rejectedCredit = { ...wideCredit, creditReference: randomUUID() };
      for (const input of [rejectedPayment, rejectedCredit]) {
        expect(await payment.execute(input, ctx)).toMatchObject({
          ok: false,
          error: { message: expect.stringContaining("legacy storage range") },
        });
      }
      expect(await repo.findById(ctx.workspaceId, invoiceId)).toEqual(previous);

      const smallerPayment = { invoiceId, amountCents: 12_345, idempotencyKey: randomUUID() };
      const smallerCredit = { invoiceId, amountCents: 6_789, creditReference: randomUUID() };
      unwrap(await payment.execute(smallerPayment, ctx));
      const { invoice: settled } = unwrap(await payment.execute(smallerCredit, ctx));
      expect(settled.totals).toMatchObject({
        paidCents: wideAmount + smallerPayment.amountCents,
        creditedCents: wideAmount + smallerCredit.amountCents,
        dueCents: amount - 2 * wideAmount - smallerPayment.amountCents - smallerCredit.amountCents,
      });
      expect(unwrap(await payment.execute(smallerPayment, ctx)).invoice).toEqual(settled);
      expect(unwrap(await payment.execute(smallerCredit, ctx)).invoice).toEqual(settled);

      const persisted = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { payments: true, credits: true },
      });
      expect(persisted.payments).toHaveLength(2);
      expect(persisted.credits).toHaveLength(2);
      expect(
        persisted.payments
          .find(({ idempotencyKey }) => idempotencyKey === widePayment.idempotencyKey)
          ?.amountMinor?.toString()
      ).toBe(String(wideAmount));
      expect(
        persisted.credits
          .find(({ reference }) => reference === wideCredit.creditReference)
          ?.amountMinor?.toString()
      ).toBe(String(wideAmount));
      expect(
        await prisma.auditLog.count({
          where: {
            entityId: invoiceId,
            action: { in: ["invoice.payment.recorded", "invoice.credit.applied"] },
          },
        })
      ).toBe(4);
    } finally {
      vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", previousWideWrites);
    }
  });
}
