import {
  Body,
  Controller,
  Get,
  MessageEvent,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Sse,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import type { Observable } from "rxjs";
import type { BillingInvoiceSendProgressEvent } from "@corely/contracts";
import {
  CreateBillingRunInputSchema,
  BillingPreviewOutputSchema,
  GetClassesBillingSettingsOutputSchema,
  UpdateClassesBillingSettingsInputSchema,
  UpdateClassesBillingSettingsOutputSchema,
} from "@corely/contracts";
import { buildUseCaseContext, resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { GetMonthlyBillingPreviewUseCase } from "../application/use-cases/get-monthly-billing-preview.usecase";
import { CreateMonthlyBillingRunUseCase } from "../application/use-cases/create-monthly-billing-run.usecase";
import { LockMonthUseCase } from "../application/use-cases/lock-month.usecase";
import { GetClassesBillingSettingsUseCase } from "../application/use-cases/get-classes-billing-settings.usecase";
import { UpdateClassesBillingSettingsUseCase } from "../application/use-cases/update-classes-billing-settings.usecase";
import { GetBillingRunSendProgressUseCase } from "../application/use-cases/get-billing-run-send-progress.usecase";
import { SseStreamFactory } from "@/shared/sse";
import {
  toBillingPreviewOutput,
  toBillingRunDto,
  toEnrollmentBillingPlanDto,
  toBillingInvoiceLinkDto,
} from "./mappers/classes.mappers";
import {
  GenerateBillingPlanInvoicesInputSchema,
  GenerateBillingPlanInvoicesOutputSchema,
  GetEnrollmentBillingPlanOutputSchema,
  UpsertEnrollmentBillingPlanInputSchema,
} from "@corely/contracts/classes";
import { GetEnrollmentBillingPlanUseCase } from "../application/use-cases/get-enrollment-billing-plan.usecase";
import { UpsertEnrollmentBillingPlanUseCase } from "../application/use-cases/upsert-enrollment-billing-plan.usecase";
import { GenerateInvoicesFromEnrollmentBillingPlanUseCase } from "../application/use-cases/generate-invoices-from-enrollment-billing-plan.usecase";
import { AuthGuard, RbacGuard, RequirePermission } from "../../identity";
import { EntitlementGuard, RequireApp } from "../../platform";

/**
 * Billing settings, monthly billing runs, enrolment billing plans and their invoices.
 * These routes take a web sign-in only: without `CliSessionGuard`, a CLI session token is refused
 * here whatever the ingress forwards.
 */
@Controller("classes")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("classes")
export class ClassesBillingController {
  constructor(
    private readonly getMonthlyBillingPreviewUseCase: GetMonthlyBillingPreviewUseCase,
    private readonly getBillingRunSendProgressUseCase: GetBillingRunSendProgressUseCase,
    private readonly createMonthlyBillingRunUseCase: CreateMonthlyBillingRunUseCase,
    private readonly lockMonthUseCase: LockMonthUseCase,
    private readonly getClassesBillingSettingsUseCase: GetClassesBillingSettingsUseCase,
    private readonly updateClassesBillingSettingsUseCase: UpdateClassesBillingSettingsUseCase,
    private readonly sseStreamFactory: SseStreamFactory,
    private readonly getEnrollmentBillingPlanUseCase: GetEnrollmentBillingPlanUseCase,
    private readonly upsertEnrollmentBillingPlanUseCase: UpsertEnrollmentBillingPlanUseCase,
    private readonly generateInvoicesFromEnrollmentBillingPlanUseCase: GenerateInvoicesFromEnrollmentBillingPlanUseCase
  ) {}

  @Get("settings")
  @RequirePermission("classes.billing")
  async getSettings(@Req() req: Request) {
    const ctx = buildUseCaseContext(req);
    const result = await this.getClassesBillingSettingsUseCase.execute(ctx);
    return GetClassesBillingSettingsOutputSchema.parse(result);
  }

  @Patch("settings")
  @RequirePermission("classes.billing")
  async updateSettings(@Body() body: unknown, @Req() req: Request) {
    const input = UpdateClassesBillingSettingsInputSchema.parse(body);
    const ctx = buildUseCaseContext(req);
    const result = await this.updateClassesBillingSettingsUseCase.execute(input, ctx);
    return UpdateClassesBillingSettingsOutputSchema.parse(result);
  }

  @Get("billing/preview")
  @RequirePermission("classes.billing")
  async previewBilling(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const month = typeof query.month === "string" ? query.month : "";
    const classGroupId = typeof query.classGroupId === "string" ? query.classGroupId : undefined;
    const payerClientId = typeof query.payerClientId === "string" ? query.payerClientId : undefined;
    const ctx = buildUseCaseContext(req);
    const preview = await this.getMonthlyBillingPreviewUseCase.execute(
      { month, classGroupId, payerClientId },
      ctx
    );
    return BillingPreviewOutputSchema.parse(toBillingPreviewOutput(preview));
  }

  @Post("billing/runs")
  @RequirePermission("classes.billing")
  async createBillingRun(@Body() body: unknown, @Req() req: Request) {
    const input = CreateBillingRunInputSchema.parse(body);
    const ctx = buildUseCaseContext(req);
    const result = await this.createMonthlyBillingRunUseCase.execute(
      { ...input, idempotencyKey: resolveIdempotencyKey(req) ?? input.idempotencyKey },
      ctx
    );
    return {
      billingRun: toBillingRunDto(result.billingRun),
      invoiceIds: result.invoiceIds,
    };
  }

  @Post("billing/runs/:id/lock")
  @RequirePermission("classes.billing")
  async lockBilling(@Param("id") id: string, @Req() req: Request) {
    const ctx = buildUseCaseContext(req);
    const run = await this.lockMonthUseCase.execute({ billingRunId: id }, ctx);
    return { billingRun: toBillingRunDto(run) };
  }

  @Sse("billing/runs/:billingRunId/send-progress/stream")
  @RequirePermission("classes.billing")
  streamBillingSendProgress(
    @Param("billingRunId") billingRunId: string,
    @Req() req: Request
  ): Observable<MessageEvent> {
    const ctx = buildUseCaseContext(req);
    return this.sseStreamFactory.createPollingStream<BillingInvoiceSendProgressEvent>(req, {
      event: "billing.invoice-send-progress",
      intervalMs: 1_500,
      timeoutMs: 90_000,
      fetchSnapshot: () => this.getBillingRunSendProgressUseCase.execute({ billingRunId }, ctx),
      isComplete: (snapshot) => snapshot.isComplete,
      toEnvelope: (payload) => payload,
      emitOnChangeOnly: true,
      hash: (snapshot) =>
        JSON.stringify({
          progress: snapshot.progress,
          isComplete: snapshot.isComplete,
        }),
    });
  }

  @Get("enrollments/:id/billing-plan")
  @RequirePermission("classes.cohort.billing.manage")
  async getEnrollmentBillingPlan(@Param("id") id: string, @Req() req: Request) {
    const ctx = buildUseCaseContext(req);
    const billingPlan = await this.getEnrollmentBillingPlanUseCase.execute(
      { enrollmentId: id },
      ctx
    );
    return GetEnrollmentBillingPlanOutputSchema.parse({
      billingPlan: billingPlan ? toEnrollmentBillingPlanDto(billingPlan) : null,
    });
  }

  @Put("enrollments/:id/billing-plan")
  @RequirePermission("classes.cohort.billing.manage")
  async upsertEnrollmentBillingPlan(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    const input = UpsertEnrollmentBillingPlanInputSchema.parse(body);
    const ctx = buildUseCaseContext(req);
    const billingPlan = await this.upsertEnrollmentBillingPlanUseCase.execute(
      {
        ...input,
        enrollmentId: id,
        idempotencyKey: resolveIdempotencyKey(req) ?? input.idempotencyKey,
      },
      ctx
    );

    return {
      billingPlan: toEnrollmentBillingPlanDto(billingPlan),
    };
  }

  @Post("enrollments/:id/billing-plan/generate-invoices")
  @RequirePermission("classes.cohort.billing.manage")
  async generateBillingPlanInvoices(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    const input = GenerateBillingPlanInvoicesInputSchema.parse(body ?? {});
    const ctx = buildUseCaseContext(req);
    const result = await this.generateInvoicesFromEnrollmentBillingPlanUseCase.execute(
      {
        ...input,
        enrollmentId: id,
        idempotencyKey: resolveIdempotencyKey(req) ?? input.idempotencyKey,
      },
      ctx
    );

    return GenerateBillingPlanInvoicesOutputSchema.parse({
      invoiceIds: result.invoiceIds,
      links: result.links.map(toBillingInvoiceLinkDto),
    });
  }
}
