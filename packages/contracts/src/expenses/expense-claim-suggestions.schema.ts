import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import {
  ExpenseClaimAmountSchema,
  ExpenseClaimCategorySchema,
  ExpenseClaimStatusSchema,
} from "./expense-claim.schema";

/**
 * Suggestions for expense claims (#345). They never change a claim: the employee applies a reading
 * through the normal draft update, and a possible duplicate is only a hint with its source.
 */
const suggestion = <T extends z.ZodTypeAny>(value: T) =>
  z
    .object({
      value,
      /** The text on the receipt this value was read from. */
      evidence: z.string().nullable(),
      /** The value is uncertain or ambiguous. */
      needsCheck: z.boolean(),
    })
    .nullable();

export const ExpenseClaimReadingSchema = z.object({
  receiptId: z.string().uuid(),
  readAt: utcInstantSchema,
  merchant: suggestion(z.string()),
  expenseDate: suggestion(localDateSchema),
  total: suggestion(z.object({ amountCents: ExpenseClaimAmountSchema, currency: z.string() })),
  category: suggestion(ExpenseClaimCategorySchema),
});

/** SAME_FILE: an identical receipt file. SAME_DETAILS: same amount, similar merchant and date. */
export const ExpenseClaimDuplicateReasonSchema = z.enum(["SAME_FILE", "SAME_DETAILS"]);
export const ExpenseClaimDuplicatesSchema = z.object({
  items: z.array(
    z.object({
      claimId: z.string().uuid(),
      status: ExpenseClaimStatusSchema,
      employeeName: z.string(),
      merchant: z.string(),
      expenseDate: localDateSchema.nullable(),
      amountCents: z.number().int().nullable(),
      currency: z.string(),
      reasons: z.array(ExpenseClaimDuplicateReasonSchema).min(1),
    })
  ),
});

/** The receipt could not be read. Manual entry always works. */
export const ExpenseClaimReadingFailedCode = "EXPENSE_CLAIM_READING_FAILED";

export type ExpenseClaimReading = z.infer<typeof ExpenseClaimReadingSchema>;
export type ExpenseClaimDuplicates = z.infer<typeof ExpenseClaimDuplicatesSchema>;
export type ExpenseClaimDuplicateReason = z.infer<typeof ExpenseClaimDuplicateReasonSchema>;
