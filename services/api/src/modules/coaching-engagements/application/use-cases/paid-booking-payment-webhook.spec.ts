import { describe, expect, it, vi } from "vitest";
import { ProcessCoachingPaymentWebhookUseCase } from "./process-coaching-payment-webhook.usecase";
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
  checkoutSessionId: string | null = "checkout"
) {
  const payment = {
    id: "payment",
    tenantId: "tenant",
    workspaceId: "workspace",
    engagementId: "engagement",
    provider: "stripe",
    providerCheckoutSessionId: checkoutSessionId,
    providerPaymentRef: "intent",
    amountCents: 8500,
    currency: "EUR",
  };
  const withinTransaction = vi.fn();
  const repo = { findPaymentById: vi.fn().mockResolvedValue(payment) };
  const checkout = { getByEngagement: vi.fn().mockResolvedValue({ bookingHoldId: "hold" }) };
  const provider = {
    getByWebhook: () => ({ verifyAndParseWebhook: async () => ({ ...captured, ...event }) }),
  };
  const bookingResolution = { reconcileProviderRefund: vi.fn() };
  const useCase = new ProcessCoachingPaymentWebhookUseCase(
    {} as Dependencies[0],
    { info: vi.fn() },
    repo as unknown as Dependencies[2],
    provider as unknown as Dependencies[3],
    { newId: () => "id" },
    { now: () => new Date() },
    { log: vi.fn() },
    { enqueue: vi.fn() },
    { withinTransaction },
    checkout as unknown as Dependencies[9],
    {} as Dependencies[10],
    bookingResolution as unknown as Dependencies[11]
  );
  return {
    withinTransaction,
    bookingResolution,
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

  it("leaves a partial refund for separate accounting reconciliation", async () => {
    const { execute, bookingResolution } = fixture({
      status: "refunded",
      refundedAmountCents: 1,
      refundRef: "refund",
    });
    await execute();
    expect(bookingResolution.reconcileProviderRefund).not.toHaveBeenCalled();
  });
});
