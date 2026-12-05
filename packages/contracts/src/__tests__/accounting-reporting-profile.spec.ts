import { describe, expect, it } from "vitest";
import {
  AccountingReportingProfileSchema,
  AccountingSettingsDtoSchema,
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  SetupAccountingInputSchema,
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
} from "../accounting";

const confirmed = { confirmedBy: "user-1", confirmedAt: "2026-12-01T10:00:00.000Z" };

describe("accounting reporting profile", () => {
  it("keeps stored Vietnamese pilot profiles readable", () => {
    const stored = {
      ...confirmed,
      legalEntityId: "le-vn",
      jurisdiction: "VN",
      regime: "TT133",
      fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
      profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
    };
    expect(AccountingReportingProfileSchema.parse(stored)).toEqual(stored);
  });

  it("parses a German SKR03 profile", () => {
    const profile = {
      ...confirmed,
      legalEntityId: "le-de",
      jurisdiction: "DE",
      regime: "HGB",
      chartOfAccounts: "SKR03",
      fiscalYear: 2027,
      profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
    };
    expect(AccountingReportingProfileSchema.parse(profile)).toEqual(profile);
    expect(AccountingSettingsDtoSchema.shape.reportingProfile.parse(profile)?.jurisdiction).toBe(
      "DE"
    );
  });

  it("rejects mixed jurisdiction fields", () => {
    expect(
      AccountingReportingProfileSchema.safeParse({
        ...confirmed,
        legalEntityId: "le-de",
        jurisdiction: "DE",
        regime: "TT133",
        chartOfAccounts: "SKR03",
        fiscalYear: 2026,
        profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
      }).success
    ).toBe(false);
  });

  it("accepts only one statutory profile at setup", () => {
    const base = { baseCurrency: "EUR", fiscalYearStartMonthDay: "01-01" };
    const germanProfile = {
      legalEntityId: "le-de",
      fiscalYear: 2026,
      profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
      accountantConfirmed: true,
    };
    expect(SetupAccountingInputSchema.safeParse({ ...base, germanProfile }).success).toBe(true);
    expect(
      SetupAccountingInputSchema.safeParse({
        ...base,
        germanProfile,
        vietnamesePilot: {
          legalEntityId: "le-vn",
          fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
          profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
          accountantConfirmed: true,
        },
      }).success
    ).toBe(false);
    expect(
      SetupAccountingInputSchema.safeParse({
        ...base,
        germanProfile: { ...germanProfile, accountantConfirmed: false },
      }).success
    ).toBe(false);
  });
});
