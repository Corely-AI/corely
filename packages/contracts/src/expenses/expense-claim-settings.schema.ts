import { z } from "zod";
import {
  ExpenseClaimAmountSchema,
  ExpenseClaimCurrencySchema,
  ExpenseClaimLimitSchema,
} from "./expense-claim.schema";

const reviewer = z.string().min(1).max(160);

/** Claims of at least this amount in this currency go to another reviewer. */
export const ExpenseClaimThresholdSchema = z
  .object({
    currency: ExpenseClaimCurrencySchema,
    amountCents: ExpenseClaimAmountSchema,
    reviewerUserId: reviewer,
  })
  .strict();

/** Who reviews claims (#343). Approval policies store the routes; this is the editable form. */
export const ExpenseClaimReviewSettingsInputSchema = z
  .object({
    /** The version the caller saw; 0 before the first save. */
    version: z.number().int().nonnegative(),
    reviewerUserId: reviewer,
    /** Reviews the claims of a person who would otherwise review their own. */
    alternateReviewerUserId: reviewer.nullable(),
    thresholds: z.array(ExpenseClaimThresholdSchema).max(20),
    limits: z.array(ExpenseClaimLimitSchema).max(20),
    requireMealParticipants: z.boolean().optional(),
  })
  .strict()
  .superRefine(({ reviewerUserId, alternateReviewerUserId, thresholds, limits }, ctx) => {
    if (alternateReviewerUserId === reviewerUserId) {
      ctx.addIssue({
        code: "custom",
        message: "Choose a different alternate reviewer",
        path: ["alternateReviewerUserId"],
      });
    }
    const steps = thresholds.map(({ currency, amountCents }) => `${currency}:${amountCents}`);
    if (new Set(steps).size !== steps.length) {
      ctx.addIssue({ code: "custom", message: "Use each amount once", path: ["thresholds"] });
    }
    if (new Set(limits.map(({ currency }) => currency)).size !== limits.length) {
      ctx.addIssue({
        code: "custom",
        message: "Use one limit for each currency",
        path: ["limits"],
      });
    }
  });

export const ExpenseClaimReviewSettingsSchema = z.object({
  version: z.number().int().nonnegative(),
  reviewerUserId: z.string().nullable(),
  alternateReviewerUserId: z.string().nullable(),
  thresholds: z.array(ExpenseClaimThresholdSchema),
  limits: z.array(ExpenseClaimLimitSchema),
  requireMealParticipants: z.boolean().optional(),
  /** Configured people who can no longer review, so their route does not work. */
  unavailableReviewerIds: z.array(z.string()),
});

export const ExpenseClaimReviewerCode = "EXPENSE_CLAIM_REVIEWER_NOT_ELIGIBLE";

export type ExpenseClaimThreshold = z.infer<typeof ExpenseClaimThresholdSchema>;
export type ExpenseClaimReviewSettingsInput = z.infer<typeof ExpenseClaimReviewSettingsInputSchema>;
export type ExpenseClaimReviewSettings = z.infer<typeof ExpenseClaimReviewSettingsSchema>;
