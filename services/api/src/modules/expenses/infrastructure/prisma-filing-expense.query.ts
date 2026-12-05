import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class FilingExpenseQuery {
  constructor(private readonly prisma: PrismaService) {}

  listApproved(workspaceId: string, periodStart: Date, periodEnd: Date, currency: string) {
    return this.prisma.expense.findMany({
      where: {
        tenantId: workspaceId,
        currency: { equals: currency, mode: "insensitive" },
        expenseDate: { gte: periodStart, lte: periodEnd },
        status: "APPROVED",
      },
    });
  }
}
