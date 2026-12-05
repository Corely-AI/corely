import { z } from "zod";

export const GERMAN_ACCOUNTING_PROFILE_VERSION = "DE-SKR03-v1" as const;
export const GERMAN_ACCOUNTING_MIN_FISCAL_YEAR = 2020;
export const GERMAN_ACCOUNTING_MAX_FISCAL_YEAR = 2100;

const profileIdentity = {
  legalEntityId: z.string().min(1),
  fiscalYear: z
    .number()
    .int()
    .min(GERMAN_ACCOUNTING_MIN_FISCAL_YEAR)
    .max(GERMAN_ACCOUNTING_MAX_FISCAL_YEAR),
  profileVersion: z.literal(GERMAN_ACCOUNTING_PROFILE_VERSION),
};

/** Request to bind a fresh ledger to a verified German company (double-entry under HGB). */
export const GermanAccountingSetupSchema = z.object({
  ...profileIdentity,
  accountantConfirmed: z.literal(true),
});

export const GermanAccountingReportingProfileSchema = z.object({
  ...profileIdentity,
  jurisdiction: z.literal("DE"),
  regime: z.literal("HGB"),
  chartOfAccounts: z.literal("SKR03"),
  confirmedBy: z.string().min(1),
  confirmedAt: z.string().datetime(),
});

export type GermanAccountingSetup = z.infer<typeof GermanAccountingSetupSchema>;
export type GermanAccountingReportingProfile = z.infer<
  typeof GermanAccountingReportingProfileSchema
>;
