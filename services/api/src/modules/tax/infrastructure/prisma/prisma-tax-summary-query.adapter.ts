import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { moneyAmountFromStorage } from "@corely/contracts";
import { TaxSummaryQueryPort, type TaxSummaryTotals } from "../../domain/ports";

@Injectable()
export class PrismaTaxSummaryQueryAdapter extends TaxSummaryQueryPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async getTotals(workspaceId: string): Promise<TaxSummaryTotals> {
    const [incomeRow] = await this.prisma.$queryRaw<Array<{ total: string | null }>>`
      SELECT SUM(l."qty" * COALESCE(l."unitPriceMinor", l."unitPriceCents")::numeric)::text AS total
      FROM billing."InvoiceLine" l
      INNER JOIN billing."Invoice" i ON i."id" = l."invoiceId"
      WHERE i."tenantId" = ${workspaceId} AND UPPER(i."currency") = 'EUR'
        AND i."status" IN ('ISSUED','SENT','PAID')
    `;

    const incomeTotalCents = moneyAmountFromStorage(incomeRow?.total ?? 0);

    const unpaidInvoicesCount = await this.prisma.invoice.count({
      where: { tenantId: workspaceId, status: { in: ["DRAFT", "ISSUED", "SENT"] as any } },
    });

    const expenseAggregation = await this.prisma.expense.aggregate({
      where: {
        tenantId: workspaceId,
        currency: { equals: "EUR", mode: "insensitive" },
        archivedAt: null,
      },
      _sum: { totalAmountCents: true },
    });

    const expenseItemsToReviewCount = await this.prisma.expense.count({
      where: { tenantId: workspaceId, status: { in: ["DRAFT", "SUBMITTED"] as any } },
    });

    return {
      incomeTotalCents,
      unpaidInvoicesCount,
      expensesTotalCents: expenseAggregation._sum.totalAmountCents ?? 0,
      expenseItemsToReviewCount,
    };
  }
}
