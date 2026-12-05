import { z } from "zod";
import { JournalEntryDtoSchema } from "./journal-entry.types";

export const PostJournalEntryInputSchema = z.object({
  entryId: z.string(),
  expectedDraftRevision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe(
      "Required when posting a draft in a Vietnamese pilot ledger over HTTP. Fetch the journal entry, review it, and send its draftRevision. Legacy ledgers can omit this field."
    ),
  idempotencyKey: z.string().optional(),
});

export type PostJournalEntryInput = z.infer<typeof PostJournalEntryInputSchema>;

export const PostJournalEntryOutputSchema = z.object({
  entry: JournalEntryDtoSchema,
});

export type PostJournalEntryOutput = z.infer<typeof PostJournalEntryOutputSchema>;
