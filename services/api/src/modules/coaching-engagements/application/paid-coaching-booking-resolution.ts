import { Inject, Injectable } from "@nestjs/common";
import { COACHING_EVENTS } from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { BookingMeetings, CoachingBookingHolds, CreateBookingUseCase } from "../../booking/public";
import { templateDocumentId } from "../../documents/public";
import {
  ExpireSignRequestsUseCase,
  GetSignRequestProgressUseCase,
  signedArtifactOwner,
} from "../../sign/public";
import type { CoachingEngagementRecord, CoachingPaymentRecord } from "../domain/coaching.types";
import { coachingPrepDueAt } from "./coaching-session-times";
import { enqueuePaidCoachingPrep, requestProgrammeSchedule } from "./paid-coaching-deadline";
import { resolvePaidBooking } from "../domain/paid-booking-resolution";
import { CoachingBookingCheckoutStore } from "../infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import {
  COACHING_PAYMENT_PROVIDER_REGISTRY,
  type CoachingPaymentProviderRegistryPort,
} from "./ports/coaching-payment-provider.port";

interface Scope {
  tenantId: string;
  workspaceId: string;
  engagementId: string;
}

interface ProviderRefund {
  paymentId: string;
  paymentRef: string;
  refundRef: string | null;
  amountCents: number;
}

export const PAID_BOOKING_CONFIRMED = "coaching.booking.confirmed.v1";
export const PAID_BOOKING_CONFIRMATION_EMAIL = "coaching.booking.confirmation-email.v1";
export const PAID_BOOKING_RELEASED = "coaching.booking.released.v1";

@Injectable()
export class PaidCoachingBookingResolution {
  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly holds: CoachingBookingHolds,
    private readonly bookings: CreateBookingUseCase,
    private readonly sign: GetSignRequestProgressUseCase,
    private readonly expireSignRequest: ExpireSignRequestsUseCase,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(COACHING_PAYMENT_PROVIDER_REGISTRY)
    private readonly providers: CoachingPaymentProviderRegistryPort,
    private readonly meetings: BookingMeetings
  ) {}

  async onSignCompleted(tenantId: string, workspaceId: string, requestId: string) {
    const link = await this.uow.withinTransaction((tx) =>
      this.repo.nativeAgreementEvent(tenantId, workspaceId, "prepared", requestId, tx)
    );
    if (link) {
      await this.resolve({ tenantId, workspaceId, engagementId: link.engagementId }, requestId);
    }
  }

  due(limit: number, afterEngagementId: string | null) {
    return this.repo.findDuePaidBookings(this.clock.now(), limit, afterEngagementId);
  }

  resolve(scope: Scope, completedRequestId?: string) {
    return this.reconcile(scope, completedRequestId);
  }

  reconcileProviderRefund(scope: Scope, providerRefund: ProviderRefund) {
    return this.reconcile(scope, undefined, providerRefund);
  }

  releaseUnsendableAgreement(scope: Scope) {
    return this.reconcile(scope, undefined, undefined, true);
  }

  private async reconcile(
    scope: Scope,
    completedRequestId?: string,
    providerRefund?: ProviderRefund,
    releaseWithoutAgreement = false
  ) {
    const { tenantId, workspaceId, engagementId } = scope;
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lockInvoiceIssuance(scope, tx);
      const checkout = await this.checkouts.getByEngagement(scope, tx);
      if (!checkout) {
        return;
      }
      const engagement = await this.repo.findEngagementById(
        tenantId,
        workspaceId,
        engagementId,
        tx
      );
      if (
        !providerRefund &&
        !completedRequestId &&
        engagement?.paymentStatus === "pending" &&
        engagement.clientPartyId === checkout.clientPartyId &&
        new Date(checkout.checkoutExpiresAt) <= this.clock.now()
      ) {
        const payment = await this.repo.findLatestPaymentByEngagement(tenantId, engagementId, tx);
        if (
          payment?.status === "pending" &&
          payment.workspaceId === workspaceId &&
          payment.sessionId
        ) {
          if (payment.providerCheckoutSessionId && payment.providerCheckoutUrl) {
            await this.providers
              .get(payment.provider)
              .closeCheckoutSession(payment.providerCheckoutSessionId);
            await this.repo.updatePayment(
              { ...payment, providerCheckoutUrl: null, updatedAt: this.clock.now() },
              tx
            );
          }
          const session = await this.repo.findSessionById(
            tenantId,
            workspaceId,
            payment.sessionId,
            tx
          );
          if (session?.engagementId === engagementId && session.status === "scheduled") {
            await this.holds.cancel({ tenantId, workspaceId, holdId: checkout.bookingHoldId }, tx);
            await this.repo.updateSession(
              { ...session, status: "cancelled", updatedAt: this.clock.now() },
              tx
            );
          }
        }
        // Late capture webhooks can still reconcile this pending payment.
        return;
      }
      if (
        !engagement ||
        (!providerRefund &&
          (engagement.contractStatus !== "pending" || engagement.paymentStatus !== "captured")) ||
        engagement.clientPartyId !== checkout.clientPartyId
      ) {
        return;
      }
      const payment = await this.repo.findLatestPaymentByEngagement(tenantId, engagementId, tx);
      if (
        !payment ||
        payment.workspaceId !== workspaceId ||
        (payment.status === "refunded" && payment.refundedAmountCents === payment.amountCents)
      ) {
        return;
      }
      if (providerRefund) {
        // A signed provider refund can precede the capture event for this same payment.
        if (
          providerRefund.paymentId !== payment.id ||
          (payment.providerPaymentRef &&
            providerRefund.paymentRef !== payment.providerPaymentRef) ||
          providerRefund.amountCents !== payment.amountCents
        ) {
          return;
        }
      } else if (payment.status !== "captured") {
        return;
      }
      if (providerRefund && engagement.contractStatus !== "pending") {
        await this.persistRefund(scope, payment, providerRefund, engagement, tx);
        return;
      }

      const holdScope = { tenantId, workspaceId, holdId: checkout.bookingHoldId };
      const hold = await this.holds.get(holdScope, tx);
      if (
        hold &&
        (hold.bookedByPartyId !== checkout.clientPartyId ||
          hold.serviceOfferingId !== checkout.serviceOfferingId)
      ) {
        return;
      }
      const requestId = await this.repo.findPaidBookingAgreement(
        { ...scope, bookingHoldId: checkout.bookingHoldId },
        tx
      );
      if (
        (completedRequestId && requestId !== completedRequestId) ||
        (releaseWithoutAgreement && (requestId || hold?.status === "CONFIRMED"))
      ) {
        return;
      }
      const agreement =
        requestId && !providerRefund
          ? await this.sign.workflowSnapshot({ tenantId, workspaceId, requestId }, tx)
          : null;
      const now = this.clock.now();
      const resolution =
        (providerRefund || releaseWithoutAgreement) && hold?.status !== "CONFIRMED"
          ? "release"
          : resolvePaidBooking({
              now,
              signatureDeadline: new Date(checkout.signatureDeadline),
              hold: hold ?? { status: "EXPIRED", expiresAt: now },
              agreement,
            });

      if (
        resolution === "confirm" &&
        requestId &&
        agreement?.artifactSha256 &&
        agreement.acceptedAt
      ) {
        const booking = await this.bookings.confirmCoachingHold(
          { holdId: checkout.bookingHoldId, bookedByPartyId: checkout.clientPartyId },
          { tenantId, workspaceId, userId: checkout.authorizedByUserId },
          tx
        );
        await this.meetings.assignHost(
          { tenantId, workspaceId, bookingId: booking.id },
          checkout.coachUserId,
          tx
        );
        const owner = signedArtifactOwner(
          { tenantId, workspaceId, requestId },
          agreement.artifactSha256
        );
        await this.repo.updateEngagement(
          {
            ...engagement,
            status: "confirmed",
            contractStatus: "signed",
            contractSignedAt: agreement.acceptedAt,
            signedContractDocumentId: templateDocumentId(owner),
            updatedAt: now,
          },
          tx
        );
        await this.repo.recordVerifiedAgreement(
          tenantId,
          workspaceId,
          engagementId,
          requestId,
          agreement.artifactSha256,
          tx
        );
        const payload = {
          workspaceId,
          engagementId,
          bookingId: booking.id,
          sessionId: payment.sessionId,
        };
        let prepScheduled = false;
        if (payment.sessionId) {
          const session = await this.repo.findSessionById(
            tenantId,
            workspaceId,
            payment.sessionId,
            tx
          );
          if (session?.engagementId === engagementId && session.status === "scheduled") {
            await this.checkouts.bindPreparationBooking(scope, booking.id, session.id, tx);
          }
          if (
            checkout.prep &&
            session?.engagementId === engagementId &&
            session.status === "scheduled"
          ) {
            await enqueuePaidCoachingPrep(
              this.outbox,
              { ...scope, sessionId: session.id },
              coachingPrepDueAt(session.startAt, checkout.prep.hoursBeforeSession),
              tx
            );
            prepScheduled = true;
          }
        }
        await this.outbox.enqueue(
          {
            tenantId,
            eventType: PAID_BOOKING_CONFIRMED,
            dispatch: "outbox-only",
            payload: prepScheduled ? { ...payload, prepScheduled } : payload,
          },
          tx
        );
        await requestProgrammeSchedule(this.outbox, scope, checkout, tx);
        await this.outbox.enqueue(
          {
            tenantId,
            eventType: PAID_BOOKING_CONFIRMATION_EMAIL,
            dispatch: "outbox-only",
            payload,
          },
          tx
        );
      }

      if (resolution === "release") {
        if (requestId) {
          await this.expireSignRequest.closeBoundRequest(
            { tenantId, workspaceId, requestId },
            now,
            tx
          );
        }
        await this.holds.cancel(holdScope, tx);
        await this.repo.updateEngagement(
          { ...engagement, contractStatus: "failed", updatedAt: now },
          tx
        );
        const session = payment.sessionId
          ? await this.repo.findSessionById(tenantId, workspaceId, payment.sessionId, tx)
          : null;
        if (session?.engagementId === engagementId && session.status === "scheduled") {
          await this.repo.updateSession({ ...session, status: "cancelled", updatedAt: now }, tx);
        }
        await this.audit.log(
          {
            tenantId,
            userId: "system",
            action: PAID_BOOKING_RELEASED,
            entityType: "CoachingEngagement",
            entityId: engagementId,
            metadata: { holdId: checkout.bookingHoldId, paymentId: payment.id },
          },
          tx
        );
        if (!providerRefund) {
          await this.outbox.enqueue(
            {
              tenantId,
              eventType: PAID_BOOKING_RELEASED,
              dispatch: "outbox-only",
              payload: { workspaceId, engagementId, paymentId: payment.id },
            },
            tx
          );
        }
      }
      if (providerRefund) {
        await this.persistRefund(scope, payment, providerRefund, engagement, tx);
      }
    });
  }

  async refund(scope: Scope, paymentId: string) {
    const { tenantId, workspaceId, engagementId } = scope;
    const checkout = await this.checkouts.getByEngagement(scope);
    if (!checkout) {
      return;
    }
    const engagement = await this.repo.findEngagementById(tenantId, workspaceId, engagementId);
    if (engagement?.contractStatus !== "failed") {
      return;
    }
    const hold = await this.holds.get({ tenantId, workspaceId, holdId: checkout.bookingHoldId });
    if (hold?.status === "CONFIRMED" || hold?.status === "ACTIVE") {
      return;
    }
    const payment = await this.repo.findPaymentById(tenantId, paymentId);
    if (
      !payment ||
      payment.workspaceId !== workspaceId ||
      payment.engagementId !== engagementId ||
      payment.status !== "captured" ||
      !payment.providerPaymentRef
    ) {
      return;
    }
    const retryAfter = payment.failureCode === "refund_failed" ? payment.providerRefundRef : null;
    const refundKey = "coaching-booking-release:" + payment.id;
    const refund = await this.providers
      .get(payment.provider)
      .refundPayment({
        paymentRef: payment.providerPaymentRef,
        amountCents: payment.amountCents,
        reason: "Coaching booking released before confirmation",
        idempotencyKey: retryAfter ? refundKey + ":after:" + retryAfter : refundKey,
        refundRef: retryAfter ? undefined : (payment.providerRefundRef ?? undefined),
      })
      .catch(async (error: unknown) => {
        if (!retryAfter) {
          await this.updateRefundAttention(scope, payment, "refund_needs_attention");
        }
        throw error;
      });
    if (refund.refundedAmountCents !== payment.amountCents) {
      await this.updateRefundAttention(scope, payment, "refund_needs_attention");
      throw new Error("Coaching release refund amount differs from captured payment");
    }
    if (refund.outcome === "failed" || refund.outcome === "pending") {
      const status = refund.outcome === "failed" ? "refund_failed" : "refund_requested";
      await this.updateRefundAttention(scope, payment, status, refund.refundRef);
      throw new Error("Coaching refund status: " + refund.outcome);
    }

    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lockInvoiceIssuance(scope, tx);
      const current = await this.repo.findPaymentById(tenantId, paymentId, tx);
      if (current?.status !== "captured") {
        return;
      }
      await this.persistRefund(
        scope,
        current,
        {
          refundRef: refund.refundRef,
          amountCents: payment.amountCents,
        },
        engagement,
        tx
      );
    });
  }

  private async persistRefund(
    scope: Scope,
    payment: CoachingPaymentRecord,
    receipt: Pick<ProviderRefund, "refundRef" | "amountCents"> &
      Partial<Pick<ProviderRefund, "paymentRef">>,
    engagement: Pick<CoachingEngagementRecord, "invoiceId" | "status">,
    tx: TransactionContext
  ) {
    const now = this.clock.now();
    const refundRef = receipt.refundRef ?? payment.providerRefundRef;
    await this.repo.updatePayment(
      {
        ...payment,
        status: "refunded",
        providerPaymentRef: receipt.paymentRef ?? payment.providerPaymentRef,
        refundedAmountCents: receipt.amountCents,
        providerRefundRef: refundRef,
        failureCode: null,
        failureMessage: null,
        refundedAt: now,
        updatedAt: now,
      },
      tx
    );
    await this.repo.createTimelineEntry(
      {
        id: "paid-booking-refund-" + payment.id,
        ...scope,
        eventType: COACHING_EVENTS.PAYMENT_REFUNDED,
        stateFrom: engagement.status,
        stateTo: engagement.status,
        actorUserId: null,
        metadata: {
          paymentId: payment.id,
          refundRef,
          refundedAmountCents: receipt.amountCents,
        },
        occurredAt: now,
        createdAt: now,
      },
      tx
    );
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: "system",
        action: "coaching.payment.refunded",
        entityType: "CoachingPayment",
        entityId: payment.id,
        metadata: { engagementId: scope.engagementId, refundRef, invoiceId: engagement.invoiceId },
      },
      tx
    );
  }

  private async updateRefundAttention(
    scope: Scope,
    payment: CoachingPaymentRecord,
    failureCode: "refund_needs_attention" | "refund_requested" | "refund_failed",
    providerRefundRef?: string
  ) {
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lockInvoiceIssuance(scope, tx);
      const current = await this.repo.findPaymentById(scope.tenantId, payment.id, tx);
      if (
        current?.status !== "captured" ||
        current.providerRefundRef !== payment.providerRefundRef ||
        current.failureCode !== payment.failureCode
      ) {
        return;
      }
      await this.repo.updatePayment(
        {
          ...current,
          failureCode,
          providerRefundRef: providerRefundRef ?? current.providerRefundRef,
          updatedAt: this.clock.now(),
        },
        tx
      );
    });
  }
}
