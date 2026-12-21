import { describe, it, expect } from "vitest";
import { CreateDealInputSchema, UpdateDealInputSchema } from "@corely/contracts";
import { formatHistoryAmount } from "./format-history-amount";

describe("deal currencies", () => {
  it("rejects malformed codes on writes and keeps historical amounts readable", () => {
    expect(
      CreateDealInputSchema.safeParse({ title: "Training", partyId: "p", currency: "EU" }).success
    ).toBe(false);
    expect(UpdateDealInputSchema.safeParse({ dealId: "d", currency: "EU" }).success).toBe(false);
    expect(formatHistoryAmount(1234, "EU", "en-US")).toBe("12.34 EU");
    expect(formatHistoryAmount(1234, "usd", "en-US")).toBe("$12.34");
  });
});
