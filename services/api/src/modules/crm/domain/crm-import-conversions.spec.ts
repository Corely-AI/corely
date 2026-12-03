import { describe, expect, it } from "vitest";
import { importDecimalCents, importCalendarDate } from "./crm-import-conversions";
describe("explicit CRM import conversions", () => {
  it("converts cents exactly under selected decimal/group separators", () => {
    expect(importDecimalCents("1.234,56", "COMMA")).toBe(123456);
    expect(importDecimalCents("1,234.56", "DOT")).toBe(123456);
    expect(importDecimalCents("0.29", "DOT")).toBe(29);
    expect(importDecimalCents("12", "COMMA")).toBe(1200);
    for (const text of ["1,23.45", "-1", "1.234", "=1+1", "1e3", "1,23,4", "9007199254740992"]) {
      expect(() => importDecimalCents(text, "DOT")).toThrow();
    }
  });
  it("enforces the owned Deal persistence range without narrowing generic custom money", () => {
    expect(importDecimalCents("21,474,836.47", "DOT", 2_147_483_647)).toBe(2_147_483_647);
    expect(() => importDecimalCents("21,474,836.48", "DOT", 2_147_483_647)).toThrow();
    expect(importDecimalCents("21,474,836.48", "DOT")).toBe(2_147_483_648);
  });
  it("requires explicit day/month ordering and rejects rollover dates", () => {
    expect(importCalendarDate("03/04/2026", "DMY")).toBe("2026-04-03");
    expect(importCalendarDate("03/04/2026", "MDY")).toBe("2026-03-04");
    expect(importCalendarDate("2024-02-29", "ISO")).toBe("2024-02-29");
    for (const text of ["31/04/2026", "29/02/2025", "01/01/99", "12/01-2026"]) {
      expect(() => importCalendarDate(text, "DMY")).toThrow();
    }
    expect(() => importCalendarDate("03/04/2026", "ISO")).toThrow();
  });
});
