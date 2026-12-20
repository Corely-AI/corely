import { z } from "zod";

export const cashBookkeepingOperations = {
  read: "bookkeeping.request.read",
  draft: "bookkeeping.cash-entry.draft",
} as const;

export const ReadCashBookkeepingRequestSchema = z.object({ requestId: z.string().uuid() }).strict();
const cashMovement = {
  registerId: z.string().min(1),
  movementType: z.enum(["EXPENSE_CASH", "SALE_CASH"]),
  amountCents: z.number().int().positive().max(2_147_483_647),
  description: z.string().trim().min(1).max(500),
  counterAccountId: z.string().min(1),
  taxMode: z.literal("NONE"),
};

export const DraftCashBookkeepingEntrySchema = ReadCashBookkeepingRequestSchema.extend({
  requestVersion: z.number().int().positive(),
  ...cashMovement,
}).strict();

export type DraftCashBookkeepingEntry = z.infer<typeof DraftCashBookkeepingEntrySchema>;

export const CashBookkeepingReviewSchema = z.object({
  ...cashMovement,
  draftId: z.string(),
  registerName: z.string(),
  counterAccountLabel: z.string(),
  cashEntryId: z.string().optional(),
  journalEntryId: z.string().optional(),
});
