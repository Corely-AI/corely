import { z } from "zod";

export const VIETNAMESE_ACCOUNTING_PROFILE_VERSION = "VN-TT133-2026-v1" as const;
export const VIETNAMESE_ACCOUNTING_FISCAL_YEAR = 2026 as const;

const profileIdentity = {
  legalEntityId: z.string().min(1),
  fiscalYear: z.literal(VIETNAMESE_ACCOUNTING_FISCAL_YEAR),
  profileVersion: z.literal(VIETNAMESE_ACCOUNTING_PROFILE_VERSION),
};

export const VietnameseAccountingSetupSchema = z.object({
  ...profileIdentity,
  accountantConfirmed: z.literal(true),
});

export const VietnameseAccountingReportingProfileSchema = z.object({
  ...profileIdentity,
  jurisdiction: z.literal("VN"),
  regime: z.literal("TT133"),
  confirmedBy: z.string().min(1),
  confirmedAt: z.string().datetime(),
});

export type VietnameseAccountingReportingProfile = z.infer<
  typeof VietnameseAccountingReportingProfileSchema
>;
