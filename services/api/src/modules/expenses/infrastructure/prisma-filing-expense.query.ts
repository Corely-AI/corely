import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class FilingExpenseQuery {
  constructor(private readonly prisma: PrismaService) {}

  listApproved(workspaceId: string, periodStart: Date, periodEnd: Date) {
    return this.prisma.expense.findMany({
      where: {
        tenantId: workspaceId,
        expenseDate: { gte: periodStart, lte: periodEnd },
        status: "APPROVED",
      },
    });
  }
}
