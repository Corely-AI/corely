import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { BudgetPlansUseCase } from "../application/budget-plans.usecase";
import { BudgetUtilizationUseCase } from "../application/budget-utilization.usecase";
import { BudgetVarianceUseCase } from "../application/budget-variance.usecase";

@Controller("budgets/plans")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class BudgetsController {
  constructor(
    private readonly plans: BudgetPlansUseCase,
    private readonly utilization: BudgetUtilizationUseCase,
    private readonly variance: BudgetVarianceUseCase
  ) {}

  @Get()
  list(@Req() req: ContextAwareRequest) {
    return this.plans.list(toUseCaseContext(req));
  }

  @Get(":month")
  detail(@Param("month") month: string, @Req() req: ContextAwareRequest) {
    return this.plans.detail(month, toUseCaseContext(req));
  }

  @Get(":month/utilization")
  getUtilization(@Param("month") month: string, @Req() req: ContextAwareRequest) {
    return this.utilization.execute(month, toUseCaseContext(req));
  }

  @Get(":month/variance")
  getVariance(@Param("month") month: string, @Req() req: ContextAwareRequest) {
    return this.variance.execute(month, toUseCaseContext(req));
  }

  @Post(":month/draft")
  draft(@Param("month") month: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.plans.write(
      "draft",
      month,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":month/publish")
  publish(@Param("month") month: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.plans.write(
      "publish",
      month,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
