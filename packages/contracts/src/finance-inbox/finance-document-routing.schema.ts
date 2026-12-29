import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

export const FinanceDocumentSourceSchema = z.enum(["VENDOR_BILL", "RECEIPT_DRAFT"]);
export const FinanceDocumentTargetSchema = z.object({
  kind: z.enum(["VENDOR_BILL", "EXPENSE", "CLAIM"]),
  id: z.string().min(1),
});
export const FinanceDocumentRouteSchema = z.enum([
  "SUPPLIER_UNPAID",
  "PERSONAL_PAID",
  "COMPANY_PAID",
  "UNKNOWN",
  "DISPUTED",
  "MIXED",
]);

export const FinanceDocumentFieldsSchema = z
  .object({
    merchant: z.string().trim().min(1).max(200).nullable(),
    expenseDate: localDateSchema.nullable(),
    // The existing finance name covers minor units in the selected ISO currency.
    amountCents: z.number().int().positive().max(2147483647).nullable(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    category: z.string().trim().min(1).max(80).nullable(),
    supplierPartyId: z.string().trim().min(1).max(100).nullable(),
  })
  .strict();

export const FinanceDocumentRoutingDetailsSchema = z
  .object({
    businessPurpose: z.string().trim().min(1).max(500).optional(),
    claimantUserId: z.string().trim().min(1).max(160).optional(),
    meal: z
      .object({
        participants: z.string().trim().min(1).max(500),
        occasion: z.string().trim().min(1).max(500),
      })
      .strict()
      .optional(),
  })
  .strict();

export const FinanceDocumentSubmissionSchema = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),
  })
  .strict();

export const FinanceDocumentRoutingRequestSchema = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    idempotencyKey: z.string().trim().min(1).max(128),
    payer: FinanceDocumentRouteSchema,
    fields: FinanceDocumentFieldsSchema,
  })
  .strict();

export const FinanceCliDocumentRoutingRequestSchema = FinanceDocumentRoutingRequestSchema.extend({
  details: FinanceDocumentRoutingDetailsSchema.optional(),
});

export const FinanceDocumentRoutingResultSchema = z.object({
  state: z.enum(["UNCLASSIFIED", "HELD", "ROUTED", "CORRECTION_REQUIRED"]),
  payer: FinanceDocumentRouteSchema.nullable(),
  target: FinanceDocumentTargetSchema.nullable(),
});

export const FinanceDocumentSubmissionResultSchema = z.object({
  state: z.literal("SUBMITTED"),
  payer: FinanceDocumentRouteSchema,
  target: FinanceDocumentTargetSchema,
});

export const FinanceDocumentRoutingPreviewSchema = FinanceDocumentRoutingResultSchema.extend({
  revision: z.string(),
  source: FinanceDocumentSourceSchema,
  id: z.string(),
  evidence: z.object({
    filename: z.string(),
    mediaType: z.string(),
    sizeBytes: z.number().int().positive(),
  }),
  suggested: FinanceDocumentFieldsSchema,
  availableRoutes: z.array(FinanceDocumentRouteSchema),
  missingFields: z.array(FinanceDocumentFieldsSchema.keyof()),
});

export type FinanceDocumentSource = z.infer<typeof FinanceDocumentSourceSchema>;
export type FinanceDocumentTarget = z.infer<typeof FinanceDocumentTargetSchema>;
export type FinanceDocumentRoute = z.infer<typeof FinanceDocumentRouteSchema>;
export type FinanceDocumentRoutingDetails = z.infer<typeof FinanceDocumentRoutingDetailsSchema>;
export type FinanceDocumentFields = z.infer<typeof FinanceDocumentFieldsSchema>;
export type FinanceDocumentRoutingRequest = z.infer<typeof FinanceDocumentRoutingRequestSchema>;
export type FinanceCliDocumentRoutingRequest = z.infer<
  typeof FinanceCliDocumentRoutingRequestSchema
>;
export type FinanceDocumentSubmission = z.infer<typeof FinanceDocumentSubmissionSchema>;
export type FinanceDocumentRoutingResult = z.infer<typeof FinanceDocumentRoutingResultSchema>;
export type FinanceDocumentRoutingPreview = z.infer<typeof FinanceDocumentRoutingPreviewSchema>;
