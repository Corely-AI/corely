import { z } from "zod";
import { GermanAccountingReportingProfileSchema } from "./german-accounting-profile";
import { VietnameseAccountingReportingProfileSchema } from "./vietnamese-accounting-profile";

/**
 * Statutory profile bound to a ledger at setup. Its presence turns on legal-entity isolation,
 * mandatory period locking and correction-by-reversal controls for that ledger.
 */
export const AccountingReportingProfileSchema = z.discriminatedUnion("jurisdiction", [
  VietnameseAccountingReportingProfileSchema,
  GermanAccountingReportingProfileSchema,
]);

export type AccountingReportingProfile = z.infer<typeof AccountingReportingProfileSchema>;
export type AccountingJurisdiction = AccountingReportingProfile["jurisdiction"];

export const ACCOUNTING_PROFILE_CURRENCY = {
  VN: "VND",
  DE: "EUR",
} as const satisfies Record<AccountingJurisdiction, string>;

export const ACCOUNTING_PROFILE_COUNTRY = {
  VN: "VN",
  DE: "DE",
} as const satisfies Record<AccountingJurisdiction, string>;

export type AccountingProfileCurrency =
  (typeof ACCOUNTING_PROFILE_CURRENCY)[AccountingJurisdiction];
