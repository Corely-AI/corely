import { z } from "zod";

/** Neutral claim facts in the outbox. They carry ids only, never amounts, merchants or reasons. */
export const ExpenseClaimEventTypeSchema = z.enum([
  "expenses.claim.submitted",
  "expenses.claim.recalled",
  "expenses.claim.withdrawn",
  "expenses.claim.approved",
  "expenses.claim.returned",
  "expenses.claim.rejected",
]);
export const ExpenseClaimEventPayloadSchema = z
  .object({
    claimId: z.string().uuid(),
    workspaceId: z.string().min(1),
    version: z.number().int().positive(),
  })
  .strict();

export type ExpenseClaimEventType = z.infer<typeof ExpenseClaimEventTypeSchema>;
