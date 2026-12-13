import { z } from "zod";
import { utcInstantSchema } from "../shared/local-date.schema";
import { VendorBillLineInputSchema } from "./create-vendor-bill.schema";

export const VendorBillSuggestionFieldSchema = z.enum([
  "supplierName",
  "billNumber",
  "billDate",
  "dueDate",
  "currency",
  "reportedTotal",
]);

export const VendorBillSuggestionSchema = z.object({
  field: VendorBillSuggestionFieldSchema,
  value: z.string().min(1).max(240),
  evidence: z.string().min(1).max(240),
  uncertain: z.boolean(),
});

export const VendorBillSuggestionsSchema = z.object({
  revision: utcInstantSchema,
  sourceFilename: z.string(),
  method: z.enum(["XML", "AI"]),
  suggestions: z.array(VendorBillSuggestionSchema).max(6),
});

export const VendorBillComparisonsSchema = z.object({
  duplicates: z.array(
    z.object({
      id: z.string(),
      billNumber: z.string().nullable(),
      billDate: z.string().nullable(),
      totalCents: z.number().int().safe(),
      currency: z.string().nullable(),
      amountScale: z.literal(0).nullable(),
      matches: z.array(z.enum(["BILL_NUMBER", "SUPPLIER_AND_TOTAL"])),
    })
  ),
  purchaseOrder: z
    .object({
      id: z.string(),
      number: z.string().nullable(),
      currency: z.string(),
      totalCents: z.number().int().safe(),
      comparison: z.enum(["TOTAL_MATCH", "LOWER_TOTAL", "MISMATCH", "INCOMPLETE"]),
    })
    .nullable(),
});

export const VendorBillComparisonInputSchema = z.object({
  billNumber: z.string().trim().min(1).max(240).optional(),
});

export const VendorBillComparisonDraftSchema = z.object({
  supplierPartyId: z.string().trim().min(1).max(128).nullable(),
  billNumber: VendorBillComparisonInputSchema.shape.billNumber.unwrap().nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  amountScale: z.literal(0).nullable(),
  lineItems: z.array(
    VendorBillLineInputSchema.pick({ unitCostCents: true }).extend({
      quantity: z.number().int().safe().positive(),
    })
  ),
});

export type VendorBillSuggestion = z.infer<typeof VendorBillSuggestionSchema>;
export type VendorBillSuggestions = z.infer<typeof VendorBillSuggestionsSchema>;
export type VendorBillComparisons = z.infer<typeof VendorBillComparisonsSchema>;
export type VendorBillComparisonDraft = z.infer<typeof VendorBillComparisonDraftSchema>;
