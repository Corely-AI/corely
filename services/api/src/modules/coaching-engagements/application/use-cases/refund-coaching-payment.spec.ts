import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type {
  CoachingEngagementRecord,
  CoachingOfferRecord,
  CoachingPaymentRecord,
} from "../../domain/coaching.types";
import { RefundCoachingPaymentUseCase } from "./refund-coaching-payment.usecase";

type Dependencies = ConstructorParameters<typeof RefundCoachingPaymentUseCase>[0];
const context = { tenantId: "tenant", workspaceId: "workspace", userId: "coach" };
const input = { engagementId: "engagement" };

function fixture(contractStatus: "pending" | "failed" | "signed", canonical: boolean) {
  const repo = mock<Dependencies["repo"]>();
  const checkouts = mock<Dependencies["checkouts"]>();
  const paymentProviders = mock<Dependencies["paymentProviders"]>();
  const now = new Date("2030-07-14T08:30:00Z");
  type Checkout = NonNullable<Awaited<ReturnType<Dependencies["checkouts"]["getByEngagement"]>>>;
  checkouts.getByEngagement.mockResolvedValue(
    canonical ? mock<Checkout>({ bookingHoldId: "paid-hold" }) : null
  );
  repo.findEngagementById.mockResolvedValue(
    mock<CoachingEngagementRecord & { offer: CoachingOfferRecord }>({
      ...context,
      id: input.engagementId,
      coachUserId: context.userId,
      contractStatus,
    })
  );
  repo.findLatestPaymentByEngagement.mockResolvedValue(
    mock<CoachingPaymentRecord>({
      id: "payment",
      tenantId: context.tenantId,
      workspaceId: context.workspaceId,
      engagementId: input.engagementId,
      status: "captured",
      providerRefundRef: null,
      failureCode: null,
      provider: "stripe",
      providerPaymentRef: "payment-intent",
      amountCents: 8500,
      checkoutCreatedAt: now,
      capturedAt: now,
      failedAt: null,
      refundedAt: null,
      createdAt: now,
      updatedAt: now,
    })
  );
  const payment = repo.findLatestPaymentByEngagement;
  repo.findPaymentById.mockImplementation(async (tenantId) =>
    payment(tenantId, input.engagementId)
  );
  repo.updatePayment.mockImplementation(async (updated) => {
    repo.findLatestPaymentByEngagement.mockResolvedValue(updated);
    return updated;
  });
  const provider = mock<ReturnType<Dependencies["paymentProviders"]["get"]>>();
  provider.refundPayment.mockResolvedValue({
    refundRef: "refund",
    refundedAmountCents: 8500,
    outcome: "succeeded",
  });
  paymentProviders.get.mockReturnValue(provider);
  const uow = mock<Dependencies["uow"]>();
  const tx = mock<Parameters<Parameters<Dependencies["uow"]["withinTransaction"]>[0]>[0]>();
  uow.withinTransaction.mockImplementation(async (fn) => fn(tx));
  const outbox = mock<Dependencies["outbox"]>();
  const useCase = new RefundCoachingPaymentUseCase({
    repo,
    uow,
    checkouts,
    paymentProviders,
    outbox,
    clock: { now: () => now },
    logger: mock(),
    audit: mock(),
    idGenerator: { newId: () => "event" },
  });
  return { useCase, repo, provider, outbox, tx };
}

describe("manual coaching refund", () => {
  it("reconciles an outstanding provider refund by reference before recording completion", async () => {
    const { useCase, repo, provider, tx } = fixture("signed", true);
    provider.refundPayment.mockResolvedValueOnce({
      outcome: "pending",
      refundRef: "pending-refund",
      refundedAmountCents: 8500,
    });
    const first = await useCase.execute(input, context);
    expect(first).toMatchObject({ value: { payment: { status: "captured" } } });
    expect(repo.createTimelineEntry).not.toHaveBeenCalled();
    expect(repo.updatePayment).toHaveBeenCalledWith(
      expect.objectContaining({ status: "captured", providerRefundRef: "pending-refund" }),
      tx
    );
    await useCase.execute(input, context);
    expect(provider.refundPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ refundRef: "pending-refund" })
    );
    expect(repo.createTimelineEntry).toHaveBeenCalledTimes(1);
  });

  it("rejects a changed amount while reconciling a pending provider refund", async () => {
    const { useCase, repo, provider } = fixture("signed", true);
    provider.refundPayment
      .mockResolvedValueOnce({
        outcome: "pending",
        refundRef: "partial",
        refundedAmountCents: 3000,
      })
      .mockResolvedValue({ outcome: "succeeded", refundRef: "partial", refundedAmountCents: 3000 });
    await expect(useCase.execute({ ...input, amountCents: 3000 }, context)).resolves.toMatchObject({
      value: { payment: { status: "captured" } },
    });
    await expect(useCase.execute(input, context)).resolves.toMatchObject({
      error: { message: "The provider refund amount differs from the requested amount" },
    });
    expect(repo.updatePayment).toHaveBeenCalledTimes(1);
    expect(repo.createTimelineEntry).not.toHaveBeenCalled();
    await expect(useCase.execute({ ...input, amountCents: 3000 }, context)).resolves.toMatchObject({
      value: { payment: { status: "refunded", refundedAmountCents: 3000 } },
    });
  });

  it("lets authorized staff requeue the full release refund without issuing a second provider refund", async () => {
    const { useCase, outbox, provider, tx } = fixture("failed", true);
    await expect(
      useCase.execute(input, { ...context, userId: "unassigned" })
    ).resolves.toMatchObject({ ok: false });
    await expect(useCase.execute({ ...input, amountCents: 3000 }, context)).resolves.toMatchObject({
      ok: false,
    });
    expect(outbox.enqueue).not.toHaveBeenCalled();
    await expect(useCase.execute(input, context)).resolves.toMatchObject({ ok: true });
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "coaching.booking.released.v1",
        payload: expect.objectContaining({ paymentId: "payment" }),
      }),
      tx
    );
    expect(provider.refundPayment).not.toHaveBeenCalled();
  });

  it("reports a rejected refund without marking the payment refunded", async () => {
    const { useCase, repo, provider, tx } = fixture("signed", true);
    provider.refundPayment.mockResolvedValueOnce({
      outcome: "failed",
      refundRef: "failed-refund",
      refundedAmountCents: 8500,
    });
    const result = await useCase.execute(input, context);
    expect(result).toMatchObject({
      error: { message: "The payment provider did not complete the refund" },
    });
    expect(repo.createTimelineEntry).not.toHaveBeenCalled();
    expect(repo.updatePayment).toHaveBeenCalledWith(
      expect.objectContaining({ status: "captured", failureCode: "refund_failed" }),
      tx
    );
  });

  it("leaves a pending canonical payment for the booking release workflow", async () => {
    const { useCase, repo, provider } = fixture("pending", true);
    expect(await useCase.execute(input, context)).toMatchObject({
      error: { message: "Refunds for unconfirmed paid bookings follow the Booking policy." },
    });
    expect(repo.updatePayment).not.toHaveBeenCalled();
    expect(provider.refundPayment).not.toHaveBeenCalled();
  });

  it.each([
    { contractStatus: "pending", canonical: false },
    { contractStatus: "signed", canonical: true },
  ] as const)(
    "preserves authorized manual refunds for %j",
    async ({ contractStatus, canonical }) => {
      const { useCase, provider } = fixture(contractStatus, canonical);
      await useCase.execute(input, context);
      expect(provider.refundPayment).toHaveBeenCalledWith(
        expect.objectContaining({ paymentRef: "payment-intent" })
      );
    }
  );
});
