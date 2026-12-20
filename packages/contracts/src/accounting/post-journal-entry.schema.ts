import { z } from "zod";
import { JournalEntryDtoSchema } from "./journal-entry.types";

export const PostJournalEntryInputSchema = z.object({
  entryId: z.string(),
  expectedDraftRevision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe(
      "Required for cash-bookkeeping and Vietnamese pilot ledger drafts posted over HTTP. Fetch the journal entry, review it, and send its draftRevision."
    ),
  idempotencyKey: z.string().optional(),
});

export type PostJournalEntryInput = z.infer<typeof PostJournalEntryInputSchema>;

export const PostJournalEntryOutputSchema = z.object({
  entry: JournalEntryDtoSchema,
});

export type PostJournalEntryOutput = z.infer<typeof PostJournalEntryOutputSchema>;
