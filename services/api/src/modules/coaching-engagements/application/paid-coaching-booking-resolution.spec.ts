import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type {
  CoachingEngagementRecord,
  CoachingOfferRecord,
  CoachingPaymentRecord,
} from "../domain/coaching.types";
import {
  PAID_BOOKING_CONFIRMATION_EMAIL,
  PAID_BOOKING_CONFIRMED,
  PAID_BOOKING_RELEASED,
  PaidCoachingBookingResolution,
} from "./paid-coaching-booking-resolution";

vi.mock("../../booking/public", () => ({
  CoachingBookingHolds: class {},
  CreateBookingUseCase: class {},
}));
vi.mock("../../documents/public", () => ({
  TemplateDocuments: class {},
  templateDocumentId: () => "sealed-document",
}));
vi.mock("../../sign/public", () => ({
  ExpireSignRequestsUseCase: class {},
  GetSignRequestProgressUseCase: class {},
  signedArtifactOwner: vi.fn(),
}));
vi.mock("../infrastructure/persist/prisma-coaching-engagement-repository.adapter", () => ({
  PrismaCoachingEngagementRepositoryAdapter: class {},
}));

type Deps = ConstructorParameters<typeof PaidCoachingBookingResolution>;
const scope = { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" };
const holdScope = { tenantId: "tenant", workspaceId: "workspace", holdId: "hold" };
const requestId = "sign-request";
const deadline = new Date("2030-07-14T08:30:00Z");
const receivedBeforeDeadline = new Date("2030-07-14T08:29:55Z");
const artifactSha256 = "a".repeat(64);

function fixture() {
  const repo = mock<Deps[0]>();
  const checkouts = mock<Deps[1]>();
  const holds = mock<Deps[2]>();
  const booking = mock<Deps[3]>();
  const sign = mock<Deps[4]>();
  const expire = mock<Deps[5]>();
  const uow = mock<Deps[6]>();
  const outbox = mock<Deps[7]>();
  const clock = mock<Deps[8]>();
  const audit = mock<Deps[9]>();
  const providers = mock<Deps[10]>();
  const tx = mock<Parameters<Parameters<Deps[6]["withinTransaction"]>[0]>[0]>();
  const engagement = mock<CoachingEngagementRecord & { offer: CoachingOfferRecord }>({
    ...scope,
    id: scope.engagementId,
    clientPartyId: "client-party",
    contractStatus: "pending",
    paymentStatus: "captured",
  });
  const payment = mock<CoachingPaymentRecord>({
    id: "payment",
    ...scope,
    sessionId: "session",
    provider: "stripe",
    providerPaymentRef: "payment-intent",
    amountCents: 8500,
    status: "captured",
  });
  const hold = {
    id: "hold",
    status: "ACTIVE" as const,
    serviceOfferingId: "service",
    expiresAt: new Date("2030-07-14T08:45:00Z"),
    startAt: new Date("2030-07-14T09:00:00Z"),
    endAt: new Date("2030-07-14T10:00:00Z"),
    bookedByPartyId: "client-party",
    bookedByName: "Sample Client",
    bookedByEmail: "sample@example.invalid",
    confirmedBookingId: null,
  };
  repo.findEngagementById.mockResolvedValue(engagement);
  repo.findLatestPaymentByEngagement.mockResolvedValue(payment);
  repo.findPaymentById.mockResolvedValue(payment);
  repo.findPaidBookingAgreement.mockResolvedValue(requestId);
  repo.updateEngagement.mockImplementation(async (next) => {
    Object.assign(engagement, next);
    return next;
  });
  repo.updatePayment.mockImplementation(async (next) => {
    Object.assign(payment, next);
    return next;
  });
  type Checkout = NonNullable<Awaited<ReturnType<Deps[1]["getByEngagement"]>>>;
  checkouts.getByEngagement.mockResolvedValue(
    mock<Checkout>({
      bookingHoldId: "hold",
      clientPartyId: "client-party",
      serviceOfferingId: "service",
      authorizedByUserId: "approver",
      signatureDeadline: deadline.toISOString(),
    })
  );
  holds.get.mockResolvedValue(hold);
  booking.confirmCoachingHold.mockResolvedValue(
    mock<Awaited<ReturnType<Deps[3]["confirmCoachingHold"]>>>({ id: "booking" })
  );
  uow.withinTransaction.mockImplementation(async (fn) => fn(tx));
  clock.now.mockReturnValue(deadline);
  const service = new PaidCoachingBookingResolution(
    repo,
    checkouts,
    holds,
    booking,
    sign,
    expire,
    uow,
    outbox,
    clock,
    audit,
    providers
  );
  return {
    service,
    repo,
    holds,
    booking,
    sign,
    expire,
    outbox,
    providers,
    engagement,
    payment,
    hold,
    tx,
  };
}

describe("paid booking workflow", () => {
  it("waits for the sealed PDF and confirms one canonical booking on replay", async () => {
    const { service, booking, sign, outbox, engagement, tx } = fixture();
    sign.workflowSnapshot.mockResolvedValue({
      acceptedAt: receivedBeforeDeadline,
      artifactSha256: null,
    });
    await service.resolve(scope);
    expect(booking.confirmCoachingHold).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();

    sign.workflowSnapshot.mockResolvedValue({ acceptedAt: receivedBeforeDeadline, artifactSha256 });
    await service.resolve(scope, requestId);
    await service.resolve(scope, requestId);
    expect(booking.confirmCoachingHold).toHaveBeenCalledTimes(1);
    expect(engagement.signedContractDocumentId).toBe("sealed-document");
    const payload = {
      workspaceId: scope.workspaceId,
      engagementId: scope.engagementId,
      bookingId: "booking",
      sessionId: "session",
    };
    expect(outbox.enqueue).toHaveBeenNthCalledWith(
      1,
      { tenantId: scope.tenantId, eventType: PAID_BOOKING_CONFIRMED, payload },
      tx
    );
    expect(outbox.enqueue).toHaveBeenNthCalledWith(
      2,
      { tenantId: scope.tenantId, eventType: PAID_BOOKING_CONFIRMATION_EMAIL, payload },
      tx
    );
  });

  it("closes and releases once at the deadline, then ignores late verification", async () => {
    const { service, booking, holds, sign, expire, outbox, providers, payment, hold, tx } =
      fixture();
    sign.workflowSnapshot.mockResolvedValue({ acceptedAt: null, artifactSha256: null });
    await service.resolve(scope);
    sign.workflowSnapshot.mockResolvedValue({ acceptedAt: deadline, artifactSha256 });
    await service.resolve(scope, requestId);
    expect(booking.confirmCoachingHold).not.toHaveBeenCalled();
    expect(holds.cancel).toHaveBeenCalledTimes(1);
    expect(holds.cancel).toHaveBeenCalledWith(holdScope, tx);
    expect(expire.closeBoundRequest).toHaveBeenCalledTimes(1);
    expect(expire.closeBoundRequest).toHaveBeenCalledWith(
      { tenantId: scope.tenantId, workspaceId: scope.workspaceId, requestId },
      deadline,
      tx
    );
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      {
        tenantId: scope.tenantId,
        eventType: PAID_BOOKING_RELEASED,
        payload: {
          workspaceId: scope.workspaceId,
          engagementId: scope.engagementId,
          paymentId: payment.id,
        },
      },
      tx
    );

    holds.get.mockResolvedValue({ ...hold, status: "CANCELLED" });
    const provider = mock<ReturnType<Deps[10]["get"]>>();
    provider.refundPayment.mockResolvedValue({
      refundRef: "stripe-refund",
      refundedAmountCents: 8500,
      outcome: "succeeded",
    });
    providers.get.mockReturnValue(provider);
    await service.refund(scope, payment.id);
    await service.refund(scope, payment.id);
    expect(provider.refundPayment).toHaveBeenCalledTimes(1);
    expect(provider.refundPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 8500,
        idempotencyKey: "coaching-booking-release:payment",
      })
    );
  });

  it("atomically releases a pending hold on a full provider refund without refunding twice", async () => {
    const { service, booking, holds, sign, expire, payment, engagement, outbox, tx } = fixture();
    const refund = {
      paymentId: payment.id,
      paymentRef: payment.providerPaymentRef!,
      refundRef: "provider-refund",
      amountCents: payment.amountCents,
    };
    await service.reconcileProviderRefund(scope, refund);
    await service.reconcileProviderRefund(scope, refund);
    expect(holds.cancel).toHaveBeenCalledTimes(1);
    expect(holds.cancel).toHaveBeenCalledWith(holdScope, tx);
    expect(expire.closeBoundRequest).toHaveBeenCalledTimes(1);
    expect(engagement.contractStatus).toBe("failed");
    expect(payment.status).toBe("refunded");
    expect(payment.providerRefundRef).toBe("provider-refund");
    expect(outbox.enqueue).not.toHaveBeenCalled();

    sign.workflowSnapshot.mockResolvedValue({ acceptedAt: receivedBeforeDeadline, artifactSha256 });
    await service.resolve(scope, requestId);
    expect(booking.confirmCoachingHold).not.toHaveBeenCalled();
  });

  it("ignores completion for a request outside the canonical hold binding", async () => {
    const { service, outbox, sign, booking } = fixture();
    await service.resolve(scope, "unrelated-sign-request");
    expect(sign.workflowSnapshot).not.toHaveBeenCalled();
    expect(booking.confirmCoachingHold).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });
});
