import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { moneyAmountFromStorage } from "@corely/contracts";
import type { Prisma } from "@prisma/client";

@Injectable()
export class FilingInvoiceQuery {
  constructor(private readonly prisma: PrismaService) {}

  async listForVat(workspaceId: string, periodStart: Date, periodEnd: Date, currency: string) {
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenantId: workspaceId,
        currency: { equals: currency, mode: "insensitive" },
        OR: [
          {
            invoiceDate: { gte: periodStart, lte: periodEnd },
          },
          {
            invoiceDate: null,
            issuedAt: { gte: periodStart, lte: periodEnd },
          },
          {
            invoiceDate: null,
            issuedAt: null,
            createdAt: { gte: periodStart, lte: periodEnd },
          },
        ],
        status: { in: ["ISSUED", "SENT", "PAID"] },
      },
      include: { lines: true },
    });
    return invoices.map(decodeFilingInvoiceAmounts);
  }

  async listPaid(workspaceId: string, currency: string) {
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenantId: workspaceId,
        currency: { equals: currency, mode: "insensitive" },
        status: "PAID",
        payments: {
          some: {},
        },
      },
      include: {
        lines: true,
        payments: {
          select: {
            paidAt: true,
          },
        },
      },
    });
    return invoices.map(decodeFilingInvoiceAmounts);
  }
}

function decodeFilingInvoiceAmounts<Row extends { lines: Prisma.InvoiceLineGetPayload<object>[] }>(
  invoice: Row
) {
  const { lines, ...invoiceFields } = invoice;
  return {
    ...invoiceFields,
    lines: lines.map(({ unitPriceMinor, ...line }) => ({
      ...line,
      unitPriceCents: moneyAmountFromStorage(unitPriceMinor ?? line.unitPriceCents),
    })),
  };
}
