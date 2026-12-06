import {
  BaseUseCase,
  ConflictError,
  ForbiddenError,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type UnitOfWorkPort,
  type UseCaseContext,
  type UseCaseError,
  err,
  ok,
} from "@corely/kernel";
import {
  COACHING_EVENTS,
  type RefundCoachingPaymentInput,
  type RefundCoachingPaymentOutput,
} from "@corely/contracts";
import type { CoachingBookingCheckoutStore } from "../../infrastructure/persist/coaching-booking-checkout.store";
import { canManageEngagement } from "../../domain/coaching-state.machine";
import { toCoachingPaymentDto } from "../mappers/coaching-dto.mapper";
import { type CoachingEngagementRepositoryPort } from "../ports/coaching-engagement-repository.port";
import { type CoachingPaymentProviderRegistryPort } from "../ports/coaching-payment-provider.port";

export class RefundCoachingPaymentUseCase extends BaseUseCase<
  RefundCoachingPaymentInput,
  RefundCoachingPaymentOutput
> {
  constructor(
    private readonly deps: {
      logger: LoggerPort;
      repo: CoachingEngagementRepositoryPort;
      paymentProviders: CoachingPaymentProviderRegistryPort;
      idGenerator: IdGeneratorPort;
      clock: ClockPort;
      audit: AuditPort;
      uow: UnitOfWorkPort;
      checkouts: Pick<CoachingBookingCheckoutStore, "getByEngagement">;
    }
  ) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: RefundCoachingPaymentInput,
    ctx: UseCaseContext
  ): Promise<Result<RefundCoachingPaymentOutput, UseCaseError>> {
    if (!ctx.tenantId || !ctx.workspaceId) {
      return err(new ValidationError("tenantId and workspaceId are required"));
    }

    const engagement = await this.deps.repo.findEngagementById(
      ctx.tenantId,
      ctx.workspaceId,
      input.engagementId
    );
    if (!engagement) {
      return err(new ValidationError("Engagement not found"));
    }
    if (!canManageEngagement(engagement, { userId: ctx.userId, roles: ctx.roles })) {
      return err(new ForbiddenError("Not authorized to manage this engagement"));
    }

    if (
      engagement.contractStatus !== "signed" &&
      (await this.deps.checkouts.getByEngagement({
        tenantId: ctx.tenantId,
        workspaceId: ctx.workspaceId,
        engagementId: engagement.id,
      }))
    ) {
      return err(
        new ConflictError("Refunds for unconfirmed paid bookings follow the Booking policy.")
      );
    }

    const payment = input.paymentId
      ? await this.deps.repo.findPaymentById(ctx.tenantId, input.paymentId)
      : await this.deps.repo.findLatestPaymentByEngagement(ctx.tenantId, engagement.id);

    if (
      !payment ||
      payment.engagementId !== engagement.id ||
      (payment.workspaceId && payment.workspaceId !== ctx.workspaceId)
    ) {
      return err(new ValidationError("Payment not found"));
    }
    if (payment.status !== "captured" || !payment.providerPaymentRef) {
      return err(new ConflictError("Only captured payments can be refunded"));
    }

    const provider = this.deps.paymentProviders.get(payment.provider);
    const retryAfter = payment.failureCode === "refund_failed" ? payment.providerRefundRef : null;
    const amountCents = input.amountCents ?? payment.amountCents;
    const refundKey = "coaching-manual-refund:" + payment.id + ":" + amountCents;
    const refund = await provider.refundPayment({
      paymentRef: payment.providerPaymentRef,
      amountCents,
      reason: input.reason,
      idempotencyKey: retryAfter ? refundKey + ":after:" + retryAfter : refundKey,
      refundRef: retryAfter ? undefined : (payment.providerRefundRef ?? undefined),
    });

    const scope = {
      tenantId: engagement.tenantId,
      workspaceId: ctx.workspaceId,
      engagementId: engagement.id,
    };
    return this.deps.uow.withinTransaction(async (tx) => {
      await this.deps.repo.lockInvoiceIssuance(scope, tx);
      const current = await this.deps.repo.findPaymentById(scope.tenantId, payment.id, tx);
      if (current?.status === "refunded") {
        return ok({ payment: toCoachingPaymentDto(current) });
      }
      if (
        current?.status !== "captured" ||
        current.providerRefundRef !== payment.providerRefundRef ||
        current.failureCode !== payment.failureCode
      ) {
        return err(new ConflictError("The payment changed during refund processing"));
      }

      const now = this.deps.clock.now();
      if (refund.outcome !== "succeeded") {
        const updated = await this.deps.repo.updatePayment(
          {
            ...current,
            providerRefundRef: refund.refundRef,
            failureCode: refund.outcome === "failed" ? "refund_failed" : "refund_requested",
            updatedAt: now,
          },
          tx
        );
        return refund.outcome === "failed"
          ? err(new ConflictError("The payment provider did not complete the refund"))
          : ok({ payment: toCoachingPaymentDto(updated) });
      }

      const updatedPayment = await this.deps.repo.updatePayment(
        {
          ...current,
          status: "refunded",
          refundedAmountCents: refund.refundedAmountCents ?? amountCents,
          providerRefundRef: refund.refundRef,
          failureCode: null,
          failureMessage: null,
          refundedAt: now,
          updatedAt: now,
        },
        tx
      );

      await this.deps.repo.createTimelineEntry(
        {
          id: this.deps.idGenerator.newId(),
          ...scope,
          eventType: COACHING_EVENTS.PAYMENT_REFUNDED,
          stateFrom: engagement.status,
          stateTo: engagement.status,
          actorUserId: ctx.userId ?? null,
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
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: ctx.userId ?? "system",
          action: "coaching.payment.refunded",
          entityType: "CoachingPayment",
          entityId: updatedPayment.id,
          metadata: {
            engagementId: engagement.id,
            refundRef: updatedPayment.providerRefundRef,
          },
        },
        tx
      );

      return ok({ payment: toCoachingPaymentDto(updatedPayment) });
    });
  }
}
