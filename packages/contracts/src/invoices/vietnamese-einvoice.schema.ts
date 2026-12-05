import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

export const VietnameseEInvoiceSeriesSchema = z
  .string()
  .trim()
  .regex(/^1C[0-9]{2}[A-Z]{3}$/);

export const VietnameseEInvoiceSettingsInputSchema = z.object({
  legalEntityId: z.string().min(1),
  enabled: z.boolean(),
  series: VietnameseEInvoiceSeriesSchema,
});
export type VietnameseEInvoiceSettingsInput = z.infer<typeof VietnameseEInvoiceSettingsInputSchema>;

export const VietnameseEInvoiceSettingsSchema = VietnameseEInvoiceSettingsInputSchema.extend({
  series: VietnameseEInvoiceSeriesSchema.nullable(),
  providerAvailable: z.boolean(),
  environment: z.literal("SANDBOX"),
});
export type VietnameseEInvoiceSettings = z.infer<typeof VietnameseEInvoiceSettingsSchema>;

export const VietnameseEInvoiceReviewInputSchema = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  confirmed: z.literal(true),
  paymentMethod: z.enum(["BANK_TRANSFER", "CASH"]),
  replacement: z
    .object({
      reason: z.string().trim().min(1).max(300),
      agreementReference: z.string().trim().min(1).max(150),
    })
    .optional(),
});
export type VietnameseEInvoiceReviewInput = z.infer<typeof VietnameseEInvoiceReviewInputSchema>;

export const VietnameseEInvoicePrepareReplacementInputSchema = z.object({
  reason: z.string().trim().min(1).max(300),
  reversalDate: localDateSchema,
  recoverRejected: z.literal(true).optional(),
});
export type VietnameseEInvoicePrepareReplacementInput = z.infer<
  typeof VietnameseEInvoicePrepareReplacementInputSchema
>;

export const VietnameseEInvoiceReconcileInputSchema = z.object({
  retryUnseen: z.boolean().optional(),
});

export const VietnameseEInvoiceAuthorityReferenceSchema = z.object({
  transactionId: z.string().min(1).max(100),
  authorityCode: z.string().min(1).max(100),
  series: VietnameseEInvoiceSeriesSchema,
  number: z.string().min(1).max(32).optional(),
  issueDate: localDateSchema,
});
export type VietnameseEInvoiceAuthorityReference = z.infer<
  typeof VietnameseEInvoiceAuthorityReferenceSchema
>;

export const VietnameseEInvoiceXmlArtifactSchema = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  sizeBytes: z.number().int().positive(),
  capturedAt: z.string().datetime(),
});

export const VietnameseEInvoiceStatusSchema = z.object({
  invoiceId: z.string().min(1),
  refId: z.string().uuid(),
  status: z.enum(["REVIEWED", "SUBMITTED", "ACCEPTED", "REJECTED"]),
  provider: z.literal("MISA_MEINVOICE"),
  reviewedAt: z.string().datetime(),
  submittedAt: z.string().datetime().optional(),
  lastCheckedAt: z.string().datetime().optional(),
  lastProviderCode: z.string().max(80).optional(),
  authority: VietnameseEInvoiceAuthorityReferenceSchema.optional(),
  originalInvoiceId: z.string().min(1).optional(),
  replacedByInvoiceId: z.string().min(1).optional(),
  xml: VietnameseEInvoiceXmlArtifactSchema.optional(),
});
export type VietnameseEInvoiceStatus = z.infer<typeof VietnameseEInvoiceStatusSchema>;

export const VietnameseEInvoiceViewSchema = z.object({
  canIssue: z.boolean(),
  canResume: z.boolean().optional(),
  canPrepareReplacement: z.boolean().optional(),
  canRecoverRejectedReplacement: z.boolean().optional(),
  settings: VietnameseEInvoiceSettingsSchema,
  record: VietnameseEInvoiceStatusSchema.nullable(),
  review: z
    .object({
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      eligible: z.boolean(),
      reason: z.string().max(300).optional(),
      originalInvoiceId: z.string().min(1).optional(),
    })
    .nullable(),
});
export type VietnameseEInvoiceView = z.infer<typeof VietnameseEInvoiceViewSchema>;
