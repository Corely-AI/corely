import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class FilingInvoiceQuery {
  constructor(private readonly prisma: PrismaService) {}

  listForVat(workspaceId: string, periodStart: Date, periodEnd: Date) {
    return this.prisma.invoice.findMany({
      where: {
        tenantId: workspaceId,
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
  }

  listPaid(workspaceId: string) {
    return this.prisma.invoice.findMany({
      where: {
        tenantId: workspaceId,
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
  }
}
