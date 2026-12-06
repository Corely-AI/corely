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
      provider: "stripe",
      providerPaymentRef: "payment-intent",
      amountCents: 8500,
      createdAt: now,
    })
  );
  repo.updatePayment.mockImplementation(async (payment) => payment);
  const provider = mock<ReturnType<Dependencies["paymentProviders"]["get"]>>();
  provider.refundPayment.mockResolvedValue({ refundRef: "refund", refundedAmountCents: 8500 });
  paymentProviders.get.mockReturnValue(provider);
  const useCase = new RefundCoachingPaymentUseCase({
    repo,
    checkouts,
    paymentProviders,
    clock: { now: () => now },
    logger: mock(),
    audit: mock(),
    idGenerator: { newId: () => "event" },
  });
  return { useCase, repo, provider };
}

describe("manual coaching refund", () => {
  it.each(["pending", "failed"] as const)(
    "leaves a %s canonical payment for the booking release workflow",
    async (contractStatus) => {
      const { useCase, repo, provider } = fixture(contractStatus, true);
      expect(await useCase.execute(input, context)).toMatchObject({
        error: { message: "Refunds for unconfirmed paid bookings follow the Booking policy." },
      });
      expect(repo.updatePayment).not.toHaveBeenCalled();
      expect(provider.refundPayment).not.toHaveBeenCalled();
    }
  );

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
