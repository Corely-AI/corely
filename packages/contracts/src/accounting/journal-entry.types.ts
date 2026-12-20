import { z } from "zod";
import { MAX_POSTED_MONEY_AMOUNT } from "../money/amount";
import { EntryStatusSchema, LineDirectionSchema, SourceTypeSchema } from "./enums";

export const JournalLineDtoSchema = z.object({
  id: z.string(),
  ledgerAccountId: z.string(),
  ledgerAccountCode: z.string().optional(),
  ledgerAccountName: z.string().optional(),
  direction: LineDirectionSchema,
  // Legacy field name. The integer counts minor units, including whole dong for VND.
  amountCents: z.number().int().positive().max(MAX_POSTED_MONEY_AMOUNT),
  currency: z.string(),
  lineMemo: z.string().nullable(),
  reference: z.string().nullable(),
  tags: z.array(z.string()).nullable(),
});

export type JournalLineDto = z.infer<typeof JournalLineDtoSchema>;

export const JournalEntryDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  entryNumber: z.string().nullable(),
  status: EntryStatusSchema,
  postingDate: z.string(), // LocalDate YYYY-MM-DD
  memo: z.string(),
  sourceType: SourceTypeSchema.nullable(),
  sourceId: z.string().nullable(),
  sourceRef: z.string().nullable(),
  managedBySource: z.boolean().optional(),
  draftRevision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe(
      "Revision of the current draft. Send the reviewed value as expectedDraftRevision when posting a cash-bookkeeping draft or a draft on a Vietnamese pilot ledger over HTTP."
    ),
  lines: z.array(JournalLineDtoSchema),
  reversesEntryId: z.string().nullable(),
  reversedByEntryId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  postedBy: z.string().nullable(),
  postedAt: z.string().nullable(),
  updatedAt: z.string(),
});

export type JournalEntryDto = z.infer<typeof JournalEntryDtoSchema>;

// Input schemas for lines
export const JournalLineInputSchema = z.object({
  ledgerAccountId: z.string(),
  direction: LineDirectionSchema,
  // Legacy field name. The integer counts minor units, including whole dong for VND.
  amountCents: z.number().int().positive().max(MAX_POSTED_MONEY_AMOUNT),
  currency: z.string(),
  lineMemo: z.string().optional(),
  reference: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

export type JournalLineInput = z.infer<typeof JournalLineInputSchema>;
