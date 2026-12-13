import { Inject, Injectable } from "@nestjs/common";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { calculateBudgetVariance } from "../domain/budget-variance";
import { BudgetPlansUseCase } from "./budget-plans.usecase";
import { BudgetUtilizationUseCase } from "./budget-utilization.usecase";

@Injectable()
export class BudgetVarianceUseCase {
  constructor(
    private readonly plans: BudgetPlansUseCase,
    private readonly utilization: BudgetUtilizationUseCase,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async execute(month: string, ctx: UseCaseContext) {
    const [{ versions }, utilization] = await Promise.all([
      this.plans.detail(month, ctx),
      this.utilization.execute(month, ctx),
    ]);
    return calculateBudgetVariance(
      versions,
      utilization,
      this.clock.now().toISOString().slice(0, 10)
    );
  }
}
