import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@corely/kernel";
import {
  GetPaidCoachingReceiptSchema,
  PaidCoachingAvailabilityOutputSchema,
  PaidCoachingOfferOutputSchema,
  PaidCoachingReceiptOutputSchema,
  PaidCoachingCheckoutOutputSchema,
  PublicBookingAvailabilityInputSchema,
  RequestCoachingBookingVerificationSchema,
  RequestPaidCoachingReceiptVerificationSchema,
  StartPaidCoachingBookingSchema,
} from "@corely/contracts";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import {
  assertPublicModuleEnabled,
  getPublicWorkspaceMetadata,
  PublicWorkspaceRoute,
} from "../../../shared/public";
import type { ContextAwareRequest } from "../../../shared/request-context";
import {
  GetPaidCoachingServiceUseCase,
  LegacyPublicBookingAvailabilityUseCase,
  LegacyPublicBookingRateLimit,
} from "../../booking/public";
import { CoachingClientVerification } from "../application/coaching-client-verification";
import { resolvePaidCoachingWindow } from "../application/paid-coaching-window";
import { StartPaidBookingCheckoutUseCase } from "../application/use-cases/start-paid-booking-checkout.usecase";

@Controller("public/coaching/:serviceId")
@PublicWorkspaceRoute()
export class PaidCoachingBookingController {
  constructor(
    private readonly serviceQuery: GetPaidCoachingServiceUseCase,
    private readonly availability: LegacyPublicBookingAvailabilityUseCase,
    private readonly verification: CoachingClientVerification,
    private readonly checkout: StartPaidBookingCheckoutUseCase,
    private readonly env: EnvService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async service(@Param("serviceId") serviceId: string, @Req() req: ContextAwareRequest) {
    const { service } = await this.resolve(serviceId, req);
    return PaidCoachingOfferOutputSchema.parse({
      name: service.serviceName,
      currency: service.currency,
      priceCents: service.priceCents,
      durationMinutes: service.durationMinutes,
      signatureDeadlineMinutesBeforeStart: service.signatureDeadlineMinutesBeforeStart,
      refundPolicy: service.refundPolicy,
      programme: service.programme,
    });
  }

  @Get("availability")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async slots(
    @Param("serviceId") serviceId: string,
    @Query() query: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { service, scope } = await this.resolve(serviceId, req);
    const input = PublicBookingAvailabilityInputSchema.parse({ ...(query as object), serviceId });
    const slots = await this.availability.forPaidService(input, scope, "UTC", service.resourceId);
    const now = this.clock.now();
    const isEligible = (startAt: string) =>
      resolvePaidCoachingWindow(
        new Date(startAt),
        service.signatureDeadlineMinutesBeforeStart,
        now
      ) !== null;
    return PaidCoachingAvailabilityOutputSchema.parse({
      ...slots,
      timeSlots: slots.timeSlots
        .filter((slot) => isEligible(slot.startAt))
        .map((slot) => ({
          ...slot,
          sessionStartAt: new Date(
            Date.parse(slot.startAt) + service.bufferBeforeMinutes * 60_000
          ).toISOString(),
        })),
    });
  }

  @Post("verify-email")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async verifyEmail(
    @Param("serviceId") serviceId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { scope } = await this.resolve(serviceId, req);
    const input = RequestCoachingBookingVerificationSchema.parse(body);
    await this.verification.request(
      scope,
      serviceId,
      input.name,
      input.email,
      this.entryUrl(req, serviceId)
    );
    return { sent: true };
  }

  @Post("checkout")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async startCheckout(
    @Param("serviceId") serviceId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { service, scope } = await this.resolve(serviceId, req);
    const input = StartPaidCoachingBookingSchema.parse(body);
    const checkout = await this.checkout.execute({
      scope,
      service,
      startAt: new Date(input.startAt),
      verificationToken: input.verificationToken,
      idempotencyKey: input.idempotencyKey,
      receiptUrl: this.entryUrl(req, serviceId),
    });
    return PaidCoachingCheckoutOutputSchema.parse(checkout);
  }

  @Post("receipt/verify-email")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async verifyReceiptEmail(
    @Param("serviceId") serviceId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const ctx = buildUseCaseContext(req);
    if (!ctx.tenantId || !ctx.workspaceId) {
      throw new NotFoundException();
    }
    const input = RequestPaidCoachingReceiptVerificationSchema.parse(body);
    await this.checkout.requestReceiptVerification(
      { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
      serviceId,
      input.engagementId,
      input.email,
      this.entryUrl(req, serviceId)
    );
    return { sent: true };
  }

  @Post("receipt")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async receipt(
    @Param("serviceId") serviceId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const ctx = buildUseCaseContext(req);
    if (!ctx.tenantId || !ctx.workspaceId) {
      throw new NotFoundException();
    }
    const input = GetPaidCoachingReceiptSchema.parse(body);
    const receipt = await this.checkout.receipt(
      { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
      serviceId,
      input.engagementId,
      input.verificationToken
    );
    return { ...receipt, ...PaidCoachingReceiptOutputSchema.parse(receipt) };
  }

  private entryUrl(req: ContextAwareRequest, serviceId: string) {
    const slug = getPublicWorkspaceMetadata(buildUseCaseContext(req))?.workspaceSlug;
    if (!slug || !this.env.WEB_BASE_URL) {
      throw new NotFoundException();
    }
    return new URL(
      "/w/" + encodeURIComponent(slug) + "/coaching/" + encodeURIComponent(serviceId),
      this.env.WEB_BASE_URL
    );
  }

  private async resolve(serviceId: string, req: ContextAwareRequest) {
    const ctx = buildUseCaseContext(req);
    if (
      !this.env.COACHING_PAID_BOOKING_ENABLED ||
      !ctx.tenantId ||
      !ctx.workspaceId ||
      assertPublicModuleEnabled(ctx, "booking")
    ) {
      throw new NotFoundException();
    }
    const scope = { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId };
    const service = await this.serviceQuery.execute(scope.tenantId, scope.workspaceId, serviceId);
    if (!service?.autoSendAfterPayment) {
      throw new NotFoundException();
    }
    return { service, scope };
  }
}
