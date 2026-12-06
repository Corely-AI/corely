import type { PrismaCoachingEngagementRepositoryAdapter } from "../../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { CoachingBookingPaymentStore } from "../../infrastructure/persist/coaching-booking-payment.store";
import { Injectable, Inject, ServiceUnavailableException } from "@nestjs/common";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { COACHING_EVENTS } from "@corely/contracts";
import { resolveGatedStatus } from "../../domain/coaching-state.machine";
import type {
  CoachingEngagementRecord,
  CoachingOfferRecord,
  CoachingPaymentRecord,
} from "../../domain/coaching.types";
import { CoachingBookingHolds } from "../../../booking/public";
import {
  CoachingBookingCheckoutStore,
  type CoachingBookingCheckout,
} from "../../infrastructure/persist/coaching-booking-checkout.store";
import { type CoachingEngagementRepositoryPort } from "../ports/coaching-engagement-repository.port";
import {
  type CoachingPaymentProviderRegistryPort,
  type CoachingPaymentProviderWebhookEvent,
} from "../ports/coaching-payment-provider.port";

@Injectable()
export class ProcessCoachingPaymentWebhookUseCase {
  constructor(
    private readonly checkoutPayments: CoachingBookingPaymentStore,
    @Inject("coaching-engagements/logger")
    private readonly logger: { info: (...args: any[]) => void },
    @Inject("coaching-engagements/repo")
    private readonly repo: CoachingEngagementRepositoryPort &
      Pick<PrismaCoachingEngagementRepositoryAdapter, "lockInvoiceIssuance">,
    @Inject("coaching-engagements/payment-provider-registry")
    private readonly paymentProviders: CoachingPaymentProviderRegistryPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly checkoutStore: CoachingBookingCheckoutStore,
    private readonly bookingHolds: CoachingBookingHolds
  ) {}

  async execute(providerName: string, rawBody: Buffer, signature?: string): Promise<void> {
    const provider = this.paymentProviders.getByWebhook(providerName);
    const parsed = await provider.verifyAndParseWebhook({ rawBody, signature });

    if (!parsed.tenantId || !parsed.paymentId) {
      this.logger.info("coaching.payment_webhook.ignored", parsed.eventType);
      return;
    }

    const payment = await this.repo.findPaymentById(parsed.tenantId, parsed.paymentId);
    if (!payment) {
      return;
    }
    const checkout = payment.workspaceId
      ? await this.checkoutStore.getByEngagement({
          tenantId: payment.tenantId,
          workspaceId: payment.workspaceId,
          engagementId: payment.engagementId,
        })
      : null;
    if (checkout && parsed.status === "captured") {
      await this.capturePaidBooking(payment, checkout, parsed);
      return;
    }
    if (checkout && parsed.status === "refunded") {
      const workspaceId = payment.workspaceId;
      if (
        !workspaceId ||
        parsed.provider !== payment.provider ||
        parsed.providerAccount ||
        parsed.engagementId !== payment.engagementId ||
        parsed.paymentRef !== payment.providerPaymentRef ||
        parsed.refundedAmountCents !== payment.amountCents
      ) {
        return;
      }
      await this.uow.withinTransaction(async (tx) => {
        const scope = {
          tenantId: payment.tenantId,
          workspaceId,
          engagementId: payment.engagementId,
        };
        await this.repo.lockInvoiceIssuance(scope, tx);
        const current = await this.repo.findPaymentById(payment.tenantId, payment.id, tx);
        const engagement = await this.repo.findEngagementById(
          payment.tenantId,
          workspaceId,
          payment.engagementId,
          tx
        );
        if (current?.status === "captured" && engagement?.contractStatus === "failed") {
          await this.handleRefunded(payment.tenantId, engagement, current, parsed, tx);
        }
      });
      return;
    }
    if (checkout && parsed.status === "failed") {
      if (parsed.eventType !== "payment_intent.payment_failed") {
        await this.releaseFailedCheckout(payment, checkout, parsed);
      }
      return;
    }

    const inserted = await this.repo.createProviderEventIfAbsent({
      id: this.idGenerator.newId(),
      tenantId: parsed.tenantId,
      provider: parsed.provider,
      providerEventId: parsed.eventId,
      eventType: parsed.eventType,
      engagementId: parsed.engagementId,
      paymentId: parsed.paymentId,
      payload: this.asRecord(parsed.rawPayload),
      processedAt: this.clock.now(),
      createdAt: this.clock.now(),
    });
    if (!inserted) {
      return;
    }

    const engagement = await this.repo.findEngagementById(
      parsed.tenantId,
      payment.workspaceId ?? "",
      payment.engagementId
    );
    if (!engagement) {
      return;
    }

    if (parsed.status === "captured") {
      await this.handleCaptured(parsed.tenantId, engagement, payment, parsed);
      return;
    }

    if (parsed.status === "failed") {
      await this.handleFailed(parsed.tenantId, engagement, payment, parsed);
      return;
    }

    if (parsed.status === "refunded") {
      await this.handleRefunded(parsed.tenantId, engagement, payment, parsed);
    }
  }

  private async capturePaidBooking(
    payment: CoachingPaymentRecord,
    checkout: CoachingBookingCheckout,
    parsed: CoachingPaymentProviderWebhookEvent
  ) {
    if (
      !payment.workspaceId ||
      parsed.provider !== payment.provider ||
      parsed.providerAccount ||
      parsed.engagementId !== payment.engagementId ||
      !parsed.checkoutSessionId ||
      parsed.amountCents !== payment.amountCents ||
      parsed.currency?.toUpperCase() !== payment.currency.toUpperCase() ||
      !parsed.paymentRef
    ) {
      return;
    }
    if (!payment.providerCheckoutSessionId) {
      throw new ServiceUnavailableException("The checkout is being registered. Retry the event.");
    }
    if (parsed.checkoutSessionId !== payment.providerCheckoutSessionId) {
      return;
    }

    const { tenantId, workspaceId, engagementId } = {
      ...payment,
      workspaceId: payment.workspaceId,
    };
    const now = this.clock.now();
    await this.uow.withinTransaction(async (tx) => {
      // Payment is the serialization point, including distinct provider events for one checkout.
      if (!(await this.checkoutPayments.claimBookingPaymentCapture(tenantId, payment.id, tx))) {
        return;
      }
      const engagement = await this.repo.findEngagementById(
        tenantId,
        workspaceId,
        engagementId,
        tx
      );
      if (!engagement) {
        throw new Error("Missing coaching engagement for checkout");
      }
      const scope = { tenantId, workspaceId, holdId: checkout.bookingHoldId };
      const hold = await this.bookingHolds.get(scope, tx);
      if (hold) {
        const graceUntil = new Date(
          Math.min(
            new Date(checkout.signatureDeadline).getTime() + 15 * 60_000,
            hold.startAt.getTime() - 1
          )
        );
        await this.bookingHolds.extend(scope, graceUntil, tx);
      }
      await this.checkoutPayments.recordProviderEvent(
        {
          id: this.idGenerator.newId(),
          tenantId,
          provider: parsed.provider,
          providerEventId: parsed.eventId,
          eventType: parsed.eventType,
          engagementId,
          paymentId: payment.id,
          payload: this.asRecord(parsed.rawPayload),
          processedAt: now,
          createdAt: now,
        },
        tx
      );
      await this.handleCaptured(tenantId, engagement, payment, parsed, tx);
    });
  }

  private async releaseFailedCheckout(
    payment: CoachingPaymentRecord,
    checkout: CoachingBookingCheckout,
    parsed: CoachingPaymentProviderWebhookEvent
  ) {
    const { tenantId, workspaceId, engagementId } = payment;
    if (
      !workspaceId ||
      parsed.provider !== payment.provider ||
      parsed.providerAccount ||
      parsed.engagementId !== engagementId ||
      parsed.checkoutSessionId !== payment.providerCheckoutSessionId
    ) {
      return;
    }
    await this.uow.withinTransaction(async (tx) => {
      if (!(await this.checkoutPayments.claimBookingPaymentCapture(tenantId, payment.id, tx))) {
        return;
      }
      const current = await this.repo.findPaymentById(tenantId, payment.id, tx);
      if (current?.status !== "pending") {
        return;
      }
      const engagement = await this.repo.findEngagementById(
        tenantId,
        workspaceId,
        engagementId,
        tx
      );
      if (!engagement) {
        throw new Error("Missing coaching engagement for checkout");
      }
      await this.bookingHolds.cancel({ tenantId, workspaceId, holdId: checkout.bookingHoldId }, tx);
      await this.handleFailed(tenantId, engagement, current, parsed, tx);
    });
  }

  private async handleCaptured(
    tenantId: string,
    engagement: CoachingEngagementRecord & { offer: CoachingOfferRecord },
    payment: CoachingPaymentRecord,
    parsed: CoachingPaymentProviderWebhookEvent,
    tx?: TransactionContext
  ) {
    const now = this.clock.now();
    const updatedPayment = await this.repo.updatePayment(
      {
        ...payment,
        status: "captured",
        providerCheckoutSessionId: parsed.checkoutSessionId ?? payment.providerCheckoutSessionId,
        providerPaymentRef: parsed.paymentRef ?? payment.providerPaymentRef,
        failureCode: null,
        failureMessage: null,
        capturedAt: payment.capturedAt ?? now,
        updatedAt: now,
      },
      tx
    );

    const previousStatus = engagement.status;
    const updatedEngagement = await this.repo.updateEngagement(
      {
        ...engagement,
        paymentStatus: "captured",
        stripeCheckoutSessionId:
          parsed.provider === "stripe"
            ? (parsed.checkoutSessionId ?? engagement.stripeCheckoutSessionId)
            : engagement.stripeCheckoutSessionId,
        stripePaymentIntentId:
          parsed.provider === "stripe"
            ? (parsed.paymentRef ?? engagement.stripePaymentIntentId)
            : engagement.stripePaymentIntentId,
        status: resolveGatedStatus(engagement.offer, {
          paymentStatus: "captured",
          contractStatus: engagement.contractStatus,
          prepRequired: Boolean(engagement.offer.prepFormTemplate),
          prepSubmitted: false,
        }),
        updatedAt: now,
      },
      tx
    );

    await this.repo.createTimelineEntry(
      {
        id: this.idGenerator.newId(),
        tenantId,
        workspaceId: updatedEngagement.workspaceId,
        engagementId: updatedEngagement.id,
        eventType: COACHING_EVENTS.PAYMENT_CAPTURED,
        stateFrom: previousStatus,
        stateTo: updatedEngagement.status,
        actorUserId: null,
        metadata: {
          paymentId: updatedPayment.id,
          checkoutSessionId: updatedPayment.providerCheckoutSessionId,
          paymentIntentId: updatedPayment.providerPaymentRef,
        },
        occurredAt: now,
        createdAt: now,
      },
      tx
    );
    await this.audit.log(
      {
        tenantId,
        userId: "system",
        action: "coaching.payment.captured",
        entityType: "CoachingPayment",
        entityId: updatedPayment.id,
        metadata: { engagementId: updatedEngagement.id },
      },
      tx
    );
    await this.outbox.enqueue(
      {
        tenantId,
        eventType: COACHING_EVENTS.PAYMENT_CAPTURED,
        payload: {
          workspaceId: updatedEngagement.workspaceId,
          engagementId: updatedEngagement.id,
          checkoutSessionId: updatedPayment.providerCheckoutSessionId ?? undefined,
        },
      },
      tx
    );
  }

  private async handleFailed(
    tenantId: string,
    engagement: CoachingEngagementRecord & { offer: any },
    payment: CoachingPaymentRecord,
    parsed: CoachingPaymentProviderWebhookEvent,
    tx?: TransactionContext
  ) {
    const now = this.clock.now();
    const updatedPayment = await this.repo.updatePayment(
      {
        ...payment,
        status: "failed",
        providerPaymentRef: parsed.paymentRef ?? payment.providerPaymentRef,
        failureCode: parsed.failureCode,
        failureMessage: parsed.failureMessage,
        failedAt: payment.failedAt ?? now,
        updatedAt: now,
      },
      tx
    );

    const previousStatus = engagement.status;
    const updatedEngagement = await this.repo.updateEngagement(
      {
        ...engagement,
        paymentStatus: "failed",
        status: resolveGatedStatus(engagement.offer, {
          paymentStatus: "failed",
          contractStatus: engagement.contractStatus,
          prepRequired: Boolean(engagement.offer.prepFormTemplate),
          prepSubmitted: false,
        }),
        updatedAt: now,
      },
      tx
    );

    if (updatedPayment.sessionId && engagement.workspaceId) {
      const session = await this.repo.findSessionById(
        tenantId,
        engagement.workspaceId,
        updatedPayment.sessionId,
        tx
      );
      if (session && session.status !== "cancelled") {
        await this.repo.updateSession(
          {
            ...session,
            status: "cancelled",
            updatedAt: now,
          },
          tx
        );
      }
    }

    await this.repo.createTimelineEntry(
      {
        id: this.idGenerator.newId(),
        tenantId,
        workspaceId: updatedEngagement.workspaceId,
        engagementId: updatedEngagement.id,
        eventType: COACHING_EVENTS.PAYMENT_FAILED,
        stateFrom: previousStatus,
        stateTo: updatedEngagement.status,
        actorUserId: null,
        metadata: {
          paymentId: updatedPayment.id,
          failureCode: updatedPayment.failureCode,
          failureMessage: updatedPayment.failureMessage,
        },
        occurredAt: now,
        createdAt: now,
      },
      tx
    );
    await this.audit.log(
      {
        tenantId,
        userId: "system",
        action: "coaching.payment.failed",
        entityType: "CoachingPayment",
        entityId: updatedPayment.id,
        metadata: { engagementId: updatedEngagement.id },
      },
      tx
    );
  }

  private async handleRefunded(
    tenantId: string,
    engagement: CoachingEngagementRecord & { offer: any },
    payment: CoachingPaymentRecord,
    parsed: CoachingPaymentProviderWebhookEvent,
    tx?: TransactionContext
  ) {
    const now = this.clock.now();
    const updatedPayment = await this.repo.updatePayment(
      {
        ...payment,
        status: "refunded",
        providerPaymentRef: parsed.paymentRef ?? payment.providerPaymentRef,
        providerRefundRef: parsed.refundRef ?? payment.providerRefundRef,
        refundedAmountCents: parsed.refundedAmountCents ?? payment.amountCents,
        refundedAt: payment.refundedAt ?? now,
        ...(tx ? { failureCode: null, failureMessage: null } : {}),
        updatedAt: now,
      },
      tx
    );

    await this.repo.createTimelineEntry(
      {
        id: this.idGenerator.newId(),
        tenantId,
        workspaceId: engagement.workspaceId,
        engagementId: engagement.id,
        eventType: COACHING_EVENTS.PAYMENT_REFUNDED,
        stateFrom: engagement.status,
        stateTo: engagement.status,
        actorUserId: null,
        metadata: {
          paymentId: updatedPayment.id,
          refundRef: updatedPayment.providerRefundRef,
          refundedAmountCents: updatedPayment.refundedAmountCents,
        },
        occurredAt: now,
        createdAt: now,
      },
      tx
    );
    await this.audit.log(
      {
        tenantId,
        userId: "system",
        action: "coaching.payment.refunded",
        entityType: "CoachingPayment",
        entityId: updatedPayment.id,
        metadata: {
          engagementId: engagement.id,
          invoiceId: engagement.invoiceId,
          refundRef: updatedPayment.providerRefundRef,
        },
      },
      tx
    );
  }

  private asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, unknown>;
  }
}
