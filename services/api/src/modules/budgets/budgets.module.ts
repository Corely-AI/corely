import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform/platform.module";
import { VendorBillLinkModule } from "../purchasing/vendor-bill-link.module";
import { BudgetsController } from "./adapters/budgets.controller";
import { BUDGET_PLANS } from "./application/budget-plans.port";
import { BudgetPlansUseCase } from "./application/budget-plans.usecase";
import { BudgetUtilizationUseCase } from "./application/budget-utilization.usecase";
import { BudgetVarianceUseCase } from "./application/budget-variance.usecase";
import { BudgetsAccessService } from "./application/budgets-access.service";
import { ExtBudgetPlansAdapter } from "./infrastructure/ext-budget-plans.adapter";

@Module({
  imports: [DataModule, KernelModule, IdentityModule, PlatformModule, VendorBillLinkModule],
  providers: [
    BudgetsAccessService,
    BudgetPlansUseCase,
    BudgetUtilizationUseCase,
    BudgetVarianceUseCase,
    { provide: BUDGET_PLANS, useClass: ExtBudgetPlansAdapter },
  ],
  controllers: [BudgetsController],
  exports: [BudgetVarianceUseCase],
})
export class BudgetsModule {}
