import { describe, expect, it, vi } from "vitest";
import { ProcessCoachingPaymentWebhookUseCase } from "./process-coaching-payment-webhook.usecase";
import { mock } from "vitest-mock-extended";
import type { CoachingPaymentProviderWebhookEvent } from "../ports/coaching-payment-provider.port";

vi.mock("../../../booking/public", () => ({ CoachingBookingHolds: class {} }));
vi.mock("../paid-coaching-booking-resolution", () => ({ PaidCoachingBookingResolution: class {} }));
type Dependencies = ConstructorParameters<typeof ProcessCoachingPaymentWebhookUseCase>;

const captured = {
  provider: "stripe",
  tenantId: "tenant",
  engagementId: "engagement",
  paymentId: "payment",
  checkoutSessionId: "checkout",
  paymentRef: "intent",
  currency: "eur",
  amountCents: 8500,
  status: "captured",
} as const;

function fixture(
  event: Partial<CoachingPaymentProviderWebhookEvent> = {},
  checkoutSessionId: string | null = "checkout",
  paymentRef: string | null = "intent"
) {
  const payment = {
    id: "payment",
    tenantId: "tenant",
    workspaceId: "workspace",
    engagementId: "engagement",
    provider: "stripe",
    providerCheckoutSessionId: checkoutSessionId,
    providerPaymentRef: paymentRef,
    amountCents: 8500,
    currency: "EUR",
  };
  const withinTransaction = vi.fn();
  const repo = mock<Dependencies[2]>();
  repo.findPaymentById.mockResolvedValue({
    ...mock<NonNullable<Awaited<ReturnType<Dependencies[2]["findPaymentById"]>>>>(),
    ...payment,
  });
  const checkoutPayments = mock<Dependencies[0]>();
  const holds = mock<Dependencies[10]>();
  const outbox = mock<Dependencies[7]>();
  const checkout = {
    getByEngagement: vi
      .fn()
      .mockResolvedValue({ bookingHoldId: "hold", signatureDeadline: "2030-07-14T08:30:00.000Z" }),
  };
  const provider = {
    getByWebhook: () => ({ verifyAndParseWebhook: async () => ({ ...captured, ...event }) }),
  };
  const bookingResolution = { reconcileProviderRefund: vi.fn() };
  const useCase = new ProcessCoachingPaymentWebhookUseCase(
    checkoutPayments,
    { info: vi.fn() },
    repo,
    provider as unknown as Dependencies[3],
    { newId: () => "id" },
    { now: () => new Date() },
    { log: vi.fn() },
    outbox,
    { withinTransaction },
    checkout as unknown as Dependencies[9],
    holds,
    bookingResolution as unknown as Dependencies[11]
  );
  return {
    withinTransaction,
    bookingResolution,
    checkout,
    checkoutPayments,
    holds,
    repo,
    outbox,
    execute: () => useCase.execute("stripe", Buffer.alloc(0)),
  };
}

describe("paid booking capture validation", () => {
  it.each([
    { checkoutSessionId: "other" },
    { currency: "usd" },
    { amountCents: 1 },
    { providerAccount: "other-merchant" },
    { engagementId: "other" },
  ])("ignores a mismatched provider result %j", async (event) => {
    const request = fixture(event);
    await request.execute();
    expect(request.withinTransaction).not.toHaveBeenCalled();
  });

  it("claims a matching capture and hands it off within the reconciliation transaction", async () => {
    const { execute, checkoutPayments, repo, holds, outbox, withinTransaction } = fixture();
    const tx = mock<Parameters<Parameters<Dependencies[8]["withinTransaction"]>[0]>[0]>();
    withinTransaction.mockImplementation(async (run) => run(tx));
    checkoutPayments.claimBookingPaymentCapture.mockResolvedValueOnce(true);
    holds.get.mockResolvedValue(
      mock<NonNullable<Awaited<ReturnType<Dependencies[10]["get"]>>>>({
        startAt: new Date("2030-07-14T09:00:00.000Z"),
      })
    );
    holds.extend.mockResolvedValue(true);
    type Engagement = NonNullable<Awaited<ReturnType<typeof repo.findEngagementById>>>;
    const engagement = {
      ...mock<Engagement>(),
      id: captured.engagementId,
      workspaceId: "workspace",
      offer: { ...mock<Engagement["offer"]>(), paymentRequired: true, prepFormTemplate: null },
    };
    repo.findEngagementById.mockResolvedValue(engagement);
    repo.updateEngagement.mockResolvedValue(engagement);
    repo.updatePayment.mockImplementation(async (payment) => payment);

    await execute();
    await execute();

    expect(repo.lockInvoiceIssuance).toHaveBeenCalledWith(
      { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" },
      tx
    );
    expect(checkoutPayments.claimBookingPaymentCapture).toHaveBeenCalledWith(
      "tenant",
      "payment",
      tx
    );
    expect(outbox.enqueue).toHaveBeenCalledTimes(3);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "coaching.booking.recheck.v1",
        availableAt: new Date("2030-07-14T08:45:00.000Z"),
        payload: expect.objectContaining({ deadline: "verification" }),
      }),
      tx
    );
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "coaching.booking.recheck.v1",
        payload: expect.objectContaining({ deadline: "signature" }),
      }),
      tx
    );
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "coaching.payment.captured" }),
      tx
    );
  });

  it("does not allow expiration of a legacy checkout to change the engagement", async () => {
    const { execute, checkout, repo } = fixture({
      eventType: "checkout.session.expired",
      status: "failed",
    });
    checkout.getByEngagement.mockResolvedValue(null);
    await execute();
    expect(repo.updatePayment).not.toHaveBeenCalled();
    expect(repo.updateEngagement).not.toHaveBeenCalled();
  });

  it("requests redelivery while the trusted checkout is being registered", async () => {
    const request = fixture({}, null);
    await expect(request.execute()).rejects.toMatchObject({ status: 503 });
    expect(request.withinTransaction).not.toHaveBeenCalled();
  });
});

describe("paid booking provider refund validation", () => {
  it("reconciles an observed full refund against the original payment", async () => {
    const { execute, bookingResolution } = fixture({
      status: "refunded",
      refundedAmountCents: 8500,
      refundRef: "refund",
    });
    await execute();
    expect(bookingResolution.reconcileProviderRefund).toHaveBeenCalledWith(
      { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" },
      { paymentId: "payment", paymentRef: "intent", refundRef: "refund", amountCents: 8500 }
    );
  });

  it("hands off a full provider refund even before the capture reference is recorded", async () => {
    const { execute, bookingResolution } = fixture(
      {
        status: "refunded",
        refundedAmountCents: 8500,
        refundRef: "refund",
      },
      "checkout",
      null
    );
    await execute();
    expect(bookingResolution.reconcileProviderRefund).toHaveBeenCalledWith(
      { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" },
      { paymentId: "payment", paymentRef: "intent", refundRef: "refund", amountCents: 8500 }
    );
  });

  it.each([{ refundedAmountCents: 1 }, { currency: "usd" }])(
    "leaves a partial or mismatched refund for separate accounting reconciliation %j",
    async (overrides) => {
      const { execute, bookingResolution } = fixture({
        status: "refunded",
        refundedAmountCents: 8500,
        refundRef: "refund",
        ...overrides,
      });
      await execute();
      expect(bookingResolution.reconcileProviderRefund).not.toHaveBeenCalled();
    }
  );
});
