import { z } from "zod";

const amount = z.number().safe().int().nonnegative();
const evidenceRef = z.string().trim().min(1).max(500);

export const RecordVendorBillVatReviewInputSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  expectedBillRevision: z.string().datetime(),
  invoiceEvidenceRef: evidenceRef,
  invoiceGrossMinor: amount.positive(),
  inputVatMinor: amount,
  supplierDayGrossMinor: amount.positive(),
  deductibleVatMinor: amount.nullable(),
  nonCashEvidenceRef: evidenceRef.optional(),
  reason: z.string().trim().min(3).max(1000),
});

export const VendorBillVatReviewSchema = RecordVendorBillVatReviewInputSchema.omit({
  expectedVersion: true,
  expectedBillRevision: true,
}).extend({
  vendorBillId: z.string(),
  supplierPartyId: z.string(),
  taxDate: z.string().date(),
  billRevision: z.string().datetime(),
  currency: z.literal("VND"),
  ruleVersion: z.literal("VN-input-VAT-2026-11"),
  vatProfileId: z.string().min(1),
  version: z.number().int().positive(),
  nonDeductibleVatMinor: amount.nullable(),
  reviewedBy: z.string(),
  reviewedAt: z.string().datetime(),
});

export const GetVendorBillVatReviewOutputSchema = z.object({
  review: VendorBillVatReviewSchema.nullable(),
  stale: z.boolean(),
});

export type RecordVendorBillVatReviewInput = z.infer<typeof RecordVendorBillVatReviewInputSchema>;
export type VendorBillVatReview = z.infer<typeof VendorBillVatReviewSchema>;
export type GetVendorBillVatReviewOutput = z.infer<typeof GetVendorBillVatReviewOutputSchema>;
