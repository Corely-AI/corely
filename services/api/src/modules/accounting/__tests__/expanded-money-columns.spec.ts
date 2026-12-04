import { afterEach, describe, expect, it, vi } from "vitest";
import { expandedMoneyColumns } from "@corely/data";

describe("additive money storage rollout", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the original column through the signed integer limit before opt-in", () => {
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "");
    expect(expandedMoneyColumns(2_147_483_647)).toEqual({ legacy: 2_147_483_647, expanded: null });
    expect(() => expandedMoneyColumns(2_147_483_648)).toThrow(/has not enabled/);
  });

  it("writes an exact expanded amount only after opt-in", () => {
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    expect(expandedMoneyColumns(2_500_000_001)).toEqual({ legacy: 0, expanded: 2_500_000_001 });
    expect(expandedMoneyColumns(12_345)).toEqual({ legacy: 12_345, expanded: null });
    expect(() => expandedMoneyColumns(12_345.5)).toThrow(/whole number/);
  });
});
