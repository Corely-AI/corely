import { describe, expect, it } from "vitest";
import { formatMinorUnitMoney } from "./formatters";
import { formatMinorUnitDecimal, parseMinorUnitDecimal } from "./money-amount";

describe("minor-unit amounts", () => {
  it.each([12_345, 2_500_000_001, Number.MAX_SAFE_INTEGER])(
    "round-trips %d whole đồng",
    (amount) => {
      const decimal = formatMinorUnitDecimal(amount, 0);
      expect(decimal).toBe(String(amount));
      expect(parseMinorUnitDecimal(decimal, 0)).toBe(amount);
      expect(formatMinorUnitMoney(amount, "vi-VN", "VND")).toBe(
        new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(amount)
      );
    }
  );

  it("keeps existing two-decimal amounts and formats the minor units exactly at the safe limit", () => {
    expect(parseMinorUnitDecimal("123,45", 2)).toBe(12_345);
    expect(formatMinorUnitDecimal(12_345, 2)).toBe("123.45");
    expect(formatMinorUnitMoney(12_345, "en-US", "EUR")).toBe("€123.45");
    expect(formatMinorUnitMoney(-1, "en-US", "EUR")).toBe("-€0.01");
    expect(formatMinorUnitMoney(Number.MAX_SAFE_INTEGER, "en-US", "EUR")).toBe(
      "€90,071,992,547,409.91"
    );
  });

  it("rejects fractions for VND and rejects invalid precision and unsafe numbers", () => {
    expect(parseMinorUnitDecimal("123.45", 0)).toBeUndefined();
    expect(parseMinorUnitDecimal("123.450", 2)).toBeUndefined();
    expect(parseMinorUnitDecimal("9007199254740992", 0)).toBeUndefined();
    expect(parseMinorUnitDecimal("2e9", 0)).toBeUndefined();
  });
});
