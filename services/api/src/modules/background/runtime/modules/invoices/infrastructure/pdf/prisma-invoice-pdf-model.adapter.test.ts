import type { PrismaService } from "@corely/data";
import { describe, expect, it, vi } from "vitest";
import { PrismaInvoicePdfModelAdapter } from "./prisma-invoice-pdf-model.adapter";

const currentIssuer = {
  legalName: "New issuer name",
  countryCode: "DE",
  address: { line1: "New address", countryCode: "DE" },
  taxId: "New tax ID",
  email: "new@example.invalid",
};

function setup(invoiceFields: Record<string, unknown> = {}) {
  const invoice = {
    number: "INV-FIXTURE",
    currency: "EUR",
    issuedAt: new Date("2026-11-29T12:00:00Z"),
    billToName: "Invoice customer",
    legalEntity: currentIssuer,
    paymentSnapshot: { label: "Saved transfer" },
    lines: [
      { id: "line-1", description: "Design work", qty: 1, unitPriceCents: 5000 },
      { id: "line-2", description: "Printed samples", qty: 1, unitPriceCents: 1000 },
    ],
    ...invoiceFields,
  };
  const prisma = {
    invoice: { findFirst: vi.fn().mockResolvedValue(invoice) },
    workspace: { findFirst: vi.fn().mockResolvedValue(null) },
    taxProfile: {
      findFirst: vi.fn().mockResolvedValue({ vatEnabled: true, regime: "SMALL_BUSINESS" }),
    },
    taxRate: { findFirst: vi.fn() },
  };
  return {
    prisma,
    getModel: () =>
      new PrismaInvoicePdfModelAdapter(prisma as unknown as PrismaService).getInvoicePdfModel(
        "workspace",
        "invoice"
      ),
  };
}

describe("issued invoice PDF model", () => {
  it("preserves the exact stored VAT rate and the saved issuer details", async () => {
    const { prisma, getModel } = setup({
      taxSnapshot: {
        subtotalAmountCents: 6000,
        taxTotalAmountCents: 450,
        totalAmountCents: 6450,
        lines: [{ rateBps: 750 }, { rateBps: 750 }],
      },
      issuerSnapshot: { name: "Original issuer", address: { country: "DE" }, vatId: "DE123" },
    });

    const model = await getModel();
    expect(model).toMatchObject({
      billFromName: "Original issuer",
      billFromAddress: "DE",
      issuerInfo: { vatId: "DE123", taxId: undefined, email: undefined },
      totals: { subtotal: "60,00 EUR", vatRate: "7.5%", vatAmount: "4,50 EUR", total: "64,50 EUR" },
    });
    expect(prisma.taxProfile.findFirst).not.toHaveBeenCalled();
    expect(prisma.taxRate.findFirst).not.toHaveBeenCalled();
  });

  it("shows the saved VAT amount without assigning a single rate to mixed-rate invoices", async () => {
    const { getModel } = setup({
      taxSnapshot: {
        subtotalAmountCents: 6000,
        taxTotalAmountCents: 1020,
        totalAmountCents: 7020,
        lines: [{ rateBps: 1900 }, { rateBps: 700 }],
      },
    });

    expect((await getModel())?.totals).toEqual({
      subtotal: "60,00 EUR",
      vatRate: undefined,
      vatAmount: "10,20 EUR",
      total: "70,20 EUR",
    });
  });

  it("does not add standard VAT to an older small-business invoice", async () => {
    const { prisma, getModel } = setup();

    expect(await getModel()).toMatchObject({
      billFromName: currentIssuer.legalName,
      serviceDate: undefined,
      totals: {
        subtotal: "60,00 EUR",
        vatRate: undefined,
        vatAmount: undefined,
        total: "60,00 EUR",
      },
    });
    expect(prisma.taxProfile.findFirst).toHaveBeenCalledOnce();
    expect(prisma.taxRate.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    { documentAmountScale: null, display: "60,00 VND" },
    { documentAmountScale: 0, display: "6.000 VND" },
  ])(
    "formats stored VND amounts with their document scale",
    async ({ documentAmountScale, display }) => {
      const { getModel } = setup({ currency: "VND", documentAmountScale });
      expect((await getModel())?.totals).toMatchObject({ subtotal: display, total: display });
    }
  );

  it("keeps a legacy VND PDF on the two-decimal basis after a wide price write", async () => {
    const { getModel } = setup({
      currency: "VND",
      documentAmountScale: null,
      lines: [
        {
          id: "wide-legacy-line",
          description: "Consulting",
          qty: 1,
          unitPriceCents: 0,
          unitPriceMinor: 3_000_000_000,
        },
      ],
    });

    expect((await getModel())?.totals).toMatchObject({
      subtotal: "30.000.000,00 VND",
      total: "30.000.000,00 VND",
    });
  });

  it.each(["invoice", "workspace"])(
    "preserves legacy German VAT using the %s issuer country without adding live issuer fields",
    async (entitySource) => {
      const { prisma, getModel } = setup({
        issuerSnapshot: { name: "Original issuer" },
        legalEntity: entitySource === "invoice" ? currentIssuer : null,
      });
      if (entitySource === "workspace") {
        prisma.workspace.findFirst.mockResolvedValue({
          id: "workspace",
          tenantId: "tenant",
          legalEntity: currentIssuer,
        });
      }
      prisma.taxProfile.findFirst.mockResolvedValue(null);

      expect(await getModel()).toMatchObject({
        billFromName: "Original issuer",
        billFromAddress: undefined,
        issuerInfo: { taxId: undefined, email: undefined },
        totals: {
          subtotal: "60,00 EUR",
          vatRate: "19%",
          vatAmount: "11,40 EUR",
          total: "71,40 EUR",
        },
      });
    }
  );
});
