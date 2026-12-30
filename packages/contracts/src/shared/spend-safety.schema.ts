import { z } from "zod";

export const SpendHoldReasonSchema = z.enum([
  "SAME_DOCUMENT",
  "POSSIBLE_DUPLICATE",
  "TOTAL_MISMATCH",
  "CURRENCY_MISMATCH",
  "MISSING_EVIDENCE",
  "DISPUTED",
  "VERIFY_BENEFICIARY",
]);

export const SpendSafetyReviewSchema = z.object({
  revision: z.string(),
  status: z.enum(["CLEAR", "HELD", "CLEARED"]),
  reasons: z.array(SpendHoldReasonSchema),
  canClear: z.boolean(),
  clearance: z.object({ actorId: z.string(), reason: z.string(), at: z.string() }).nullable(),
});

export const ClearSpendHoldSchema = z
  .object({
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export type SpendHoldReason = z.infer<typeof SpendHoldReasonSchema>;
export type SpendSafetyReview = z.infer<typeof SpendSafetyReviewSchema>;
export type ClearSpendHold = z.infer<typeof ClearSpendHoldSchema>;
