import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { TransactionContext } from "@corely/kernel";
import { CoachingClientVerification } from "./coaching-client-verification";

vi.mock("../../party/public", () => ({
  PartyApplication: class {},
  VerifiedCustomerLookup: class {},
}));

describe("coaching client verification", () => {
  it("uses the current Party association for a previously accepted challenge", async () => {
    type Deps = ConstructorParameters<typeof CoachingClientVerification>;
    const storage = mock<Deps[0]>();
    const parties = mock<Deps[1]>();
    const customers = mock<Deps[2]>();
    const uow = mock<Deps[5]>();
    const tx = mock<TransactionContext>();
    const scope = { tenantId: "tenant", workspaceId: "workspace" };
    const now = new Date("2030-07-14T08:30:00Z");
    storage.get.mockResolvedValue(
      mock<NonNullable<Awaited<ReturnType<Deps[0]["get"]>>>>({
        value: {
          serviceOfferingId: "service",
          name: "Client",
          email: "client@example.invalid",
          expiresAt: now.getTime() + 60_000,
        },
      })
    );
    uow.withinTransaction.mockImplementation(async (run) => run(tx));
    customers.findExactMatches
      .mockResolvedValueOnce([{ id: "original" }])
      .mockResolvedValueOnce([{ id: "current" }]);
    const verification = new CoachingClientVerification(
      storage,
      parties,
      customers,
      { now: () => now },
      mock<Deps[4]>(),
      uow
    );

    await expect(verification.verify(scope, "service", "token")).resolves.toMatchObject({
      partyId: "original",
    });
    await expect(verification.verify(scope, "service", "token")).resolves.toMatchObject({
      partyId: "current",
    });
    expect(customers.lockEmail).toHaveBeenNthCalledWith(2, "tenant", "client@example.invalid", tx);
    expect(customers.findExactMatches).toHaveBeenCalledTimes(2);
    expect(customers.lockEmail.mock.invocationCallOrder[0]).toBeLessThan(
      customers.findExactMatches.mock.invocationCallOrder[0]
    );
  });
});
