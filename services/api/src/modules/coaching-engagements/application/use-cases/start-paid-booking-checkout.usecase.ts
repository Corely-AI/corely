import { CoachingBookingPaymentStore } from "../../infrastructure/persist/coaching-booking-payment.store";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type UnitOfWorkPort,
  type OutboxPort,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  isErr,
  type ClockPort,
  type IdGeneratorPort,
  type TransactionalIdempotencyPort,
  type TransactionContext,
} from "@corely/kernel";
import { GetPublishedSingleSignerTemplateUseCase } from "../../../sign/public";
import { CoachingOfferInputSchema } from "@corely/contracts";
import {
  CoachingBookingHolds,
  GetPaidCoachingServiceUseCase,
  LegacyPublicBookingAvailabilityUseCase,
  OpenBukTimezone,
} from "../../../booking/public";
import {
  CoachingBookingCheckoutStore,
  type CoachingBookingCheckout,
} from "../../infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "../../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { CoachingPaymentProviderRegistryService } from "../../infrastructure/payments/coaching-payment-provider-registry.service";
import { BookCoachingEngagementUseCase } from "./book-coaching-engagement.usecase";
import { CoachingClientVerification } from "../coaching-client-verification";
import { enqueuePaidBookingRecheck } from "../paid-coaching-deadline";
import { resolvePaidCoachingWindow } from "../paid-coaching-window";
import { PaidCoachingMeetings } from "../paid-coaching-meetings";

type Scope = { tenantId: string; workspaceId: string };
type PaidService = NonNullable<Awaited<ReturnType<GetPaidCoachingServiceUseCase["execute"]>>>;

@Injectable()
export class StartPaidBookingCheckoutUseCase {
  constructor(
    private readonly checkoutPayments: CoachingBookingPaymentStore,
    private readonly holds: CoachingBookingHolds,
    private readonly serviceQuery: GetPaidCoachingServiceUseCase,
    private readonly signTemplates: GetPublishedSingleSignerTemplateUseCase,
    private readonly availability: LegacyPublicBookingAvailabilityUseCase,
    private readonly verification: CoachingClientVerification,
    private readonly book: BookCoachingEngagementUseCase,
    private readonly store: CoachingBookingCheckoutStore,
    private readonly repository: PrismaCoachingEngagementRepositoryAdapter,
    private readonly providers: CoachingPaymentProviderRegistryService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly ids: IdGeneratorPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly meetings: PaidCoachingMeetings,
    private readonly env: EnvService,
    private readonly timezones: OpenBukTimezone
  ) {}

  async execute(params: {
    scope: Scope;
    service: PaidService;
    startAt: Date;
    verificationToken: string;
    idempotencyKey: string;
    receiptUrl: URL;
  }) {
    const { scope, service, startAt, verificationToken, idempotencyKey, receiptUrl } = params;
    const client = await this.verification.verify(scope, service.serviceId, verificationToken);
    let checkedApproval = false;
    const prepared = await this.commands.runTransactional(
      JSON.stringify([
        "coaching.checkout",
        scope.tenantId,
        scope.workspaceId,
        client.partyId,
        idempotencyKey,
      ]),
      async (tx) => {
        const currentService = await this.serviceQuery.lockForCheckout(
          scope.tenantId,
          scope.workspaceId,
          service.serviceId,
          tx
        );
        if (!currentService || JSON.stringify(currentService) !== JSON.stringify(service)) {
          throw new ConflictException(
            "The coaching offer changed. Reload the page before booking."
          );
        }
        const appointmentPrep = this.env.COACHING_APPOINTMENT_PREP_ENABLED;
        if (!appointmentPrep && service.prep && !service.prep.meetingUrl) {
          throw new ConflictException("This service’s preparation settings are unavailable.");
        }
        await this.requireSigningApproval(
          scope,
          {
            authorizedByUserId: currentService.approvedByUserId,
            signTemplateId: currentService.signTemplateId,
            signTemplateRevision: currentService.signTemplateRevision,
            signRoleId: currentService.signRoleId,
          },
          tx
        );
        checkedApproval = true;
        const now = this.clock.now();
        const window = resolvePaidCoachingWindow(
          startAt,
          service.signatureDeadlineMinutesBeforeStart,
          now
        );
        if (!window) {
          throw new BadRequestException("Choose a slot within the available signing window");
        }
        const { checkoutExpiresAt: expiry, signatureDeadline } = window;
        const endAt = new Date(
          startAt.getTime() +
            (service.bufferBeforeMinutes + service.durationMinutes + service.bufferAfterMinutes) *
              60_000
        );
        const slots = await this.availability.forPaidService(
          {
            serviceId: service.serviceId,
            from: new Date(
              Date.UTC(startAt.getUTCFullYear(), startAt.getUTCMonth(), startAt.getUTCDate())
            ).toISOString(),
            to: endAt.toISOString(),
            day: startAt.toISOString().slice(0, 10),
          },
          scope,
          "UTC",
          service.resourceId
        );
        if (
          !slots.timeSlots.some(
            (slot) => slot.startAt === startAt.toISOString() && slot.endAt === endAt.toISOString()
          )
        ) {
          throw new ConflictException("The selected coaching slot is unavailable");
        }

        const holdId = this.ids.newId();
        const hold = await this.holds.create(
          {
            ...scope,
            holdId,
            startAt,
            endAt,
            expiresAt: expiry,
            serviceOfferingId: service.serviceId,
            resourceId: service.resourceId,
            clientPartyId: client.partyId,
            clientName: client.name,
            clientEmail: client.email,
          },
          tx
        );
        const sessionStart = new Date(
          hold.startAt.getTime() + service.bufferBeforeMinutes * 60_000
        );
        const sessionEnd = new Date(sessionStart.getTime() + service.durationMinutes * 60_000);
        const booking = await this.book.bookAgainstBookingHold(
          {
            clientPartyId: client.partyId,
            coachUserId: service.coachUserId,
            locale: "en",
            offer: CoachingOfferInputSchema.parse({
              title: { en: service.serviceName },
              priceCents: service.priceCents,
              currency: service.currency,
              sessionDurationMinutes: service.durationMinutes,
              prepFormTemplate: service.prep?.template,
              prepFormSendHoursBeforeSession: service.prep?.hoursBeforeSession,
              debriefTemplate: service.debrief?.template,
            }),
            session: { startAt: sessionStart.toISOString(), endAt: sessionEnd.toISOString() },
          },
          scope,
          tx
        );
        if (isErr(booking)) {
          throw booking.error;
        }
        const engagementId = booking.value.engagement.id;
        const snapshot: CoachingBookingCheckout = {
          bookingHoldId: holdId,
          serviceOfferingId: service.serviceId,
          clientPartyId: client.partyId,
          clientName: client.name,
          clientEmail: client.email,
          coachUserId: service.coachUserId,
          authorizedByUserId: service.approvedByUserId,
          signTemplateId: service.signTemplateId,
          signTemplateRevision: service.signTemplateRevision,
          signRoleId: service.signRoleId,
          signConsent: service.signConsent,
          checkoutExpiresAt: expiry.toISOString(),
          signatureDeadline: signatureDeadline.toISOString(),
          prep:
            appointmentPrep && service.prep
              ? { ...service.prep, meetingUrl: undefined }
              : service.prep,
          debrief: service.debrief,
          programme: service.programme && {
            sessionCount: service.programme.sessionCount,
            intervalWeeks: service.programme.intervalWeeks,
            timezone:
              (await this.timezones.forWorkspace(scope)) ??
              (await this.availability.resourceTimezone(scope.tenantId, service.resourceId)) ??
              "UTC",
            firstStartAt: sessionStart.toISOString(),
            durationMinutes: service.durationMinutes,
            bufferBeforeMinutes: service.bufferBeforeMinutes,
            bufferAfterMinutes: service.bufferAfterMinutes,
            resourceId: service.resourceId,
          },
        };
        await this.store.save({ ...scope, engagementId }, snapshot, tx);
        const paymentId = this.ids.newId();
        await this.repository.createPayment(
          {
            id: paymentId,
            ...scope,
            engagementId,
            sessionId: booking.value.session.id,
            provider: "stripe",
            status: "pending",
            amountCents: service.priceCents,
            currency: service.currency,
            refundedAmountCents: 0,
            customerEmail: client.email,
            providerCheckoutSessionId: null,
            providerCheckoutUrl: null,
            providerPaymentRef: null,
            providerRefundRef: null,
            failureCode: null,
            failureMessage: null,
            checkoutCreatedAt: now,
            capturedAt: null,
            failedAt: null,
            refundedAt: null,
            createdAt: now,
            updatedAt: now,
          },
          tx
        );
        await enqueuePaidBookingRecheck(
          this.outbox,
          { ...scope, engagementId },
          "checkout",
          expiry,
          tx
        );
        return { engagementId, paymentId };
      },
      JSON.stringify([service.serviceId, startAt.toISOString()])
    );

    const payment = await this.repository.findPaymentById(scope.tenantId, prepared.paymentId);
    const checkout = await this.store.getByEngagement({
      ...scope,
      engagementId: prepared.engagementId,
    });
    const engagement = await this.repository.findEngagementById(
      scope.tenantId,
      scope.workspaceId,
      prepared.engagementId
    );
    if (
      !payment ||
      !checkout ||
      !engagement ||
      payment.workspaceId !== scope.workspaceId ||
      checkout.clientPartyId !== client.partyId ||
      new Date(checkout.checkoutExpiresAt) <= this.clock.now()
    ) {
      throw new ConflictException("The coaching checkout has expired");
    }
    if (payment.status !== "pending") {
      throw new ConflictException("This payment is already processed");
    }
    if (!checkedApproval) {
      await this.requireSigningApproval(scope, checkout);
    }
    if (payment.providerCheckoutUrl) {
      return { ...prepared, checkoutUrl: payment.providerCheckoutUrl };
    }

    receiptUrl.searchParams.set("receipt", prepared.engagementId);
    const stripe = this.providers.get(payment.provider);
    const result = await stripe.createCheckoutSession({
      tenantId: scope.tenantId,
      engagementId: prepared.engagementId,
      paymentId: payment.id,
      title: engagement.offer.title.en ?? service.serviceName,
      amountCents: payment.amountCents,
      currency: payment.currency,
      customerEmail: checkout.clientEmail,
      successUrl: receiptUrl.toString(),
      cancelUrl: receiptUrl.toString(),
    });
    const expiry = new Date(checkout.checkoutExpiresAt);
    await this.uow.withinTransaction(async (tx) => {
      await this.repository.lockInvoiceIssuance(
        { ...scope, engagementId: prepared.engagementId },
        tx
      );
      await this.checkoutPayments.recordBookingCheckoutSession(
        scope.tenantId,
        payment.id,
        result,
        tx
      );
      if (expiry <= this.clock.now()) {
        await enqueuePaidBookingRecheck(
          this.outbox,
          { ...scope, engagementId: prepared.engagementId },
          "checkout",
          expiry,
          tx
        );
      }
    });
    if (expiry <= this.clock.now()) {
      throw new ConflictException("The coaching checkout has expired");
    }
    return { ...prepared, checkoutUrl: result.checkoutUrl };
  }

  private async requireSigningApproval(
    scope: Scope,
    approval: Pick<
      CoachingBookingCheckout,
      "authorizedByUserId" | "signTemplateId" | "signTemplateRevision" | "signRoleId"
    >,
    tx?: TransactionContext
  ) {
    try {
      const { roleId } = await this.signTemplates.execute(
        { ...scope, userId: approval.authorizedByUserId },
        approval.signTemplateId,
        approval.signTemplateRevision,
        tx
      );
      if (roleId === approval.signRoleId) {
        return;
      }
    } catch (error) {
      if (!(error instanceof ForbiddenException || error instanceof ConflictException)) {
        throw error;
      }
    }
    throw new ConflictException(
      "Corely Sign approval must be renewed before this service can accept payments."
    );
  }

  async requestReceiptVerification(
    scope: Scope,
    serviceOfferingId: string,
    engagementId: string,
    email: string,
    url: URL
  ) {
    const checkout = await this.store.getByEngagement({ ...scope, engagementId });
    if (
      !checkout ||
      checkout.serviceOfferingId !== serviceOfferingId ||
      checkout.clientEmail.toLowerCase() !== email.toLowerCase()
    ) {
      return;
    }
    url.searchParams.set("receipt", engagementId);
    await this.verification.request(
      scope,
      serviceOfferingId,
      checkout.clientName,
      checkout.clientEmail,
      url
    );
  }

  async receipt(
    scope: Scope,
    serviceOfferingId: string,
    engagementId: string,
    verificationToken: string
  ) {
    const client = await this.verification.verify(scope, serviceOfferingId, verificationToken, {
      createCustomer: false,
    });
    const checkout = await this.store.getByEngagement({ ...scope, engagementId });
    const engagement = await this.repository.findEngagementById(
      scope.tenantId,
      scope.workspaceId,
      engagementId
    );
    if (
      !checkout ||
      !engagement ||
      checkout.clientPartyId !== client.partyId ||
      checkout.serviceOfferingId !== serviceOfferingId
    ) {
      throw new ForbiddenException();
    }
    const hold = await this.holds.get({ ...scope, holdId: checkout.bookingHoldId });
    const latest = await this.repository.findLatestPaymentByEngagement(
      scope.tenantId,
      engagementId
    );
    const payment = latest?.workspaceId === scope.workspaceId ? latest : null;
    const fullyRefunded =
      payment?.status === "refunded" && payment.refundedAmountCents === payment.amountCents;
    const refundNeedsAttention =
      payment?.failureCode === "refund_needs_attention" || payment?.failureCode === "refund_failed";
    const refundRequested =
      payment?.status === "captured" &&
      (engagement.contractStatus === "failed" || Boolean(payment.providerRefundRef));
    const refundStatus = fullyRefunded
      ? "completed"
      : refundNeedsAttention
        ? "needs_attention"
        : refundRequested
          ? "requested"
          : null;
    return {
      refundStatus,
      ...(hold?.status === "CONFIRMED" && !fullyRefunded
        ? await this.meetings.forReceipt(scope, checkout, engagement)
        : {}),
      paymentStatus: fullyRefunded ? "refunded" : engagement.paymentStatus,
      engagementStatus: engagement.status,
      bookingStatus:
        hold?.status === "ACTIVE" && hold.expiresAt <= this.clock.now()
          ? "EXPIRED"
          : (hold?.status ?? "EXPIRED"),
      signatureDeadline: checkout.signatureDeadline,
      expiresAt: checkout.checkoutExpiresAt,
    };
  }
}
