import { Injectable } from "@nestjs/common";
import type { UseCaseContext } from "@corely/kernel";
import { VendorBillSpendReader } from "../../purchasing/vendor-bill-spend.public";
import { projectBudgetUtilization } from "../domain/budget-utilization";
import { BudgetsAccessService } from "./budgets-access.service";

@Injectable()
export class BudgetUtilizationUseCase {
  constructor(
    private readonly access: BudgetsAccessService,
    private readonly reader: VendorBillSpendReader
  ) {}

  async execute(month: string, ctx: UseCaseContext) {
    await this.access.authorize(ctx);
    return projectBudgetUtilization(await this.reader.read(month, ctx));
  }
}
