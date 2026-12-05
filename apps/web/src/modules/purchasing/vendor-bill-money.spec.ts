import { expect, it } from "vitest";
import { formatVendorBillMoney } from "./vendor-bill-money";

it("displays the exact VND amount in the bill's persisted basis", () => {
  expect(formatVendorBillMoney(10_001, "VND", "vi", null)).toContain("100,01");
  expect(formatVendorBillMoney(10_001, "VND", "vi", 0)).toContain("10.001");
  expect(formatVendorBillMoney(10_000, "VND", "vi", null).replace(/\s/g, "")).toBe("100₫");
});
