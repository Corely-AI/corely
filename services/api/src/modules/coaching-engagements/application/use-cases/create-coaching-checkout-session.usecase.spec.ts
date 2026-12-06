import { describe, expect, it, vi } from "vitest";
import { isErr } from "@corely/kernel";
import { CreateCoachingCheckoutSessionUseCase } from "./create-coaching-checkout-session.usecase";

type Dependencies = ConstructorParameters<typeof CreateCoachingCheckoutSessionUseCase>[0];

describe("staff coaching checkout", () => {
  it("does not create a replacement payment for an engagement owned by Booking", async () => {
    const repo = {
      findEngagementById: vi.fn().mockResolvedValue({
        id: "engagement",
        coachUserId: "coach",
        paymentStatus: "failed",
        offer: { paymentRequired: true },
      }),
      findLatestPaymentByEngagement: vi.fn(),
    };
    const checkouts = { getByEngagement: vi.fn().mockResolvedValue({ bookingHoldId: "released" }) };
    const getProvider = vi.fn();
    const useCase = new CreateCoachingCheckoutSessionUseCase({
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      repo: repo as unknown as Dependencies["repo"],
      checkouts,
      paymentProviders: { get: getProvider, getByWebhook: vi.fn() },
      customerQuery: { getCustomerBillingSnapshot: vi.fn() },
      idGenerator: { newId: () => "payment" },
      clock: { now: () => new Date() },
      audit: { log: vi.fn() },
    });

    const result = await useCase.execute(
      { engagementId: "engagement" },
      { tenantId: "tenant", workspaceId: "workspace", userId: "coach" }
    );

    expect(isErr(result) && result.error.message).toBe(
      "Use the Booking checkout link for this coaching session"
    );
    expect(checkouts.getByEngagement).toHaveBeenCalledWith({
      tenantId: "tenant",
      workspaceId: "workspace",
      engagementId: "engagement",
    });
    expect(repo.findLatestPaymentByEngagement).not.toHaveBeenCalled();
    expect(getProvider).not.toHaveBeenCalled();
  });
});
