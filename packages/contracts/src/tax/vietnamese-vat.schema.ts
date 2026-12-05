import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

export const VIETNAMESE_VAT_RULE_VERSION = "vn-2026-service-pilot-v1" as const;
export const VIETNAMESE_VAT_PILOT_START = "2026-11-01";
export const VIETNAMESE_VAT_PILOT_END_EXCLUSIVE = "2027-01-01";

export const VietnameseVatClassificationIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{1,80}$/);

export const VietnameseVatClassificationSchema = z.object({
  id: VietnameseVatClassificationIdSchema,
  label: z.string().trim().min(1).max(120),
  treatment: z.enum(["STANDARD", "TEMPORARY_REDUCED", "EXEMPT"]),
  legalBasis: z.string().trim().min(1).max(300),
});
export type VietnameseVatClassification = z.infer<typeof VietnameseVatClassificationSchema>;

export const VietnameseVatProfileSetupInputSchema = z.object({
  legalEntityId: z.string().min(1),
  accountantConfirmed: z.literal(true),
  classifications: z
    .array(VietnameseVatClassificationSchema)
    .min(1)
    .max(50)
    .refine(
      (classifications) =>
        new Set(classifications.map(({ id }) => id)).size === classifications.length,
      "The reviewed classification IDs must be unique."
    ),
});
export type VietnameseVatProfileSetupInput = z.infer<typeof VietnameseVatProfileSetupInputSchema>;

export const VietnameseVatProfileSchema = z.object({
  legalEntityId: z.string().min(1),
  method: z.literal("DEDUCTION"),
  ruleVersion: z.literal(VIETNAMESE_VAT_RULE_VERSION),
  classifications: z.array(VietnameseVatClassificationSchema),
  reviewedBy: z.string().min(1),
  reviewedAt: z.string().datetime(),
});
export type VietnameseVatProfile = z.infer<typeof VietnameseVatProfileSchema>;

export const VietnameseVatSnapshotSchema = z.object({
  profileId: z.string().min(1),
  taxDate: localDateSchema,
  ruleVersion: z.literal(VIETNAMESE_VAT_RULE_VERSION),
  legalEntityId: z.string().min(1),
  method: z.literal("DEDUCTION"),
  reviewedBy: z.string().min(1),
  reviewedAt: z.string().datetime(),
  classifications: z.array(VietnameseVatClassificationSchema),
});
export type VietnameseVatSnapshot = z.infer<typeof VietnameseVatSnapshotSchema>;
