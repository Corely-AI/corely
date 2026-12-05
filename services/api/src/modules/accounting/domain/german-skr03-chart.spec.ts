import { describe, expect, it } from "vitest";
import { GERMAN_SKR03_SERVICE_CHART, germanPeriodName } from "./german-skr03-chart";

describe("German SKR03 service chart", () => {
  it("uses unique four-digit SKR03 account codes", () => {
    const codes = GERMAN_SKR03_SERVICE_CHART.map((account) => account.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((code) => /^\d{4}$/.test(code))).toBe(true);
  });

  it("binds each system account used by ledger automation exactly once", () => {
    const keyed = GERMAN_SKR03_SERVICE_CHART.filter((account) => account.systemAccountKey);
    const byKey = Object.fromEntries(
      keyed.map((account) => [account.systemAccountKey, `${account.code}:${account.type}`])
    );
    expect(keyed).toHaveLength(Object.keys(byKey).length);
    expect(byKey).toEqual({
      Cash: "1000:Asset",
      Bank: "1200:Asset",
      AR: "1400:Asset",
      InputVat: "1576:Asset",
      AP: "1600:Liability",
      OutputVat: "1776:Liability",
      OwnersEquity: "0800:Equity",
      RetainedEarnings: "0860:Equity",
      Revenue: "8400:Income",
      OperatingExpense: "4900:Expense",
      COGS: "3200:Expense",
      Inventory: "3980:Asset",
    });
  });

  it("names monthly periods in German", () => {
    expect(germanPeriodName(2026, 0)).toBe("Januar 2026");
    expect(germanPeriodName(2026, 2)).toBe("März 2026");
    expect(germanPeriodName(2026, 11)).toBe("Dezember 2026");
  });
});
