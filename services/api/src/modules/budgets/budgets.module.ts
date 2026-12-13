import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { IdentityModule } from "../identity";
import { PlatformModule } from "../platform/platform.module";
import { BudgetsController } from "./adapters/budgets.controller";
import { BUDGET_PLANS } from "./application/budget-plans.port";
import { BudgetPlansUseCase } from "./application/budget-plans.usecase";
import { BudgetsAccessService } from "./application/budgets-access.service";
import { ExtBudgetPlansAdapter } from "./infrastructure/ext-budget-plans.adapter";

@Module({
  imports: [DataModule, KernelModule, IdentityModule, PlatformModule],
  providers: [
    BudgetsAccessService,
    BudgetPlansUseCase,
    { provide: BUDGET_PLANS, useClass: ExtBudgetPlansAdapter },
  ],
  controllers: [BudgetsController],
})
export class BudgetsModule {}
