import { z } from "zod";
import { JournalLineInputSchema } from "../accounting/journal-entry.types";

export const cashBookkeepingOperations = {
  read: "bookkeeping.request.read",
  draft: "bookkeeping.journal.draft",
} as const;

export const ReadCashBookkeepingRequestSchema = z.object({ requestId: z.string().uuid() }).strict();
export const DraftCashBookkeepingJournalSchema = ReadCashBookkeepingRequestSchema.extend({
  requestVersion: z.number().int().positive(),
  memo: z.string().trim().min(1).max(500),
  lines: z.array(JournalLineInputSchema).min(2).max(100),
}).strict();

export type DraftCashBookkeepingJournal = z.infer<typeof DraftCashBookkeepingJournalSchema>;
