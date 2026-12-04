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

export function registerInvoiceVndMoneyTests(getFixture: () => InvoiceVndMoneyFixture): void {
  it.each([12_345, 2_500_000_001])(
    "round-trips an issued invoice and payment for %d VND",
    async (amount) => {
      const { ctx, draft, finalize, invoiceInput, payment, prisma, repo, taxEngine } = getFixture();
      const { workspaceId } = ctx;
      const input = CreateInvoiceInputSchema.parse({
        ...invoiceInput,
        currency: "VND",
        invoiceDate: "2026-11-28",
        servicePeriod: { startDate: "2026-11-28", endDate: "2026-11-28" },
        lineItems: [{ description: "Service", qty: 1, unitPriceCents: amount }],
      });
      const invoice = await draft(input);
      expect(InvoiceDtoSchema.parse(invoice).totals.subtotalCents).toBe(amount);

      // This fixture isolates whole-dong transport and persistence from jurisdiction rules.
      const calculate = vi.spyOn(taxEngine, "calculate").mockImplementationOnce(async (input) => {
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
}
