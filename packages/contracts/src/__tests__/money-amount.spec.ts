import { describe, expect, it } from "vitest";
import { currencyMinorUnitDigits, moneyAmountFromStorage } from "../money/amount";

describe("posted money amounts", () => {
  it("uses whole đồng and preserves the existing EUR scale", () => {
    expect(currencyMinorUnitDigits("VND")).toBe(0);
    expect(currencyMinorUnitDigits("EUR")).toBe(2);
  });

  it("reads exact integers from both legacy and widened storage", () => {
    expect(moneyAmountFromStorage(12_345)).toBe(12_345);
    expect(moneyAmountFromStorage("2500000001")).toBe(2_500_000_001);
    expect(moneyAmountFromStorage("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => moneyAmountFromStorage("9007199254740992")).toThrow(RangeError);
    expect(() => moneyAmountFromStorage("12345.25")).toThrow(RangeError);
  });
});
