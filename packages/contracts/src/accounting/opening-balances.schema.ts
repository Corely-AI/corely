import { z } from "zod";
import { LineDirectionSchema } from "./enums";

const OpeningBalanceLineSchema = z.object({
  accountId: z.string().trim().min(1),
  direction: LineDirectionSchema,
  amountMinor: z.number().safe().int().positive(),
  outstandingItem: z
    .object({
      kind: z.enum(["customer", "supplier"]),
      partyId: z.string().trim().min(1),
      documentRef: z.string().trim().min(1).max(200),
      dueDate: z.string().date().optional(),
    })
    .optional(),
});

export const PreviewOpeningBalancesInputSchema = z.object({
  postingDate: z.string().date(),
  sourceRef: z.string().trim().min(1).max(500),
  lines: z.array(OpeningBalanceLineSchema).min(2).max(1000),
});

export const ApproveOpeningBalancesInputSchema = z.object({
  opening: PreviewOpeningBalancesInputSchema,
  reviewFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});

export const PreviewOpeningBalancesOutputSchema = z.object({
  reviewFingerprint: ApproveOpeningBalancesInputSchema.shape.reviewFingerprint,
  currency: z.enum(["VND", "EUR"]),
  debitMinor: z.number().safe().int().positive(),
  creditMinor: z.number().safe().int().positive(),
  outstandingCount: z.number().int().nonnegative(),
});

export const ApproveOpeningBalancesOutputSchema = z.object({ entryId: z.string().min(1) });

export type PreviewOpeningBalancesInput = z.infer<typeof PreviewOpeningBalancesInputSchema>;
export type PreviewOpeningBalancesOutput = z.infer<typeof PreviewOpeningBalancesOutputSchema>;
export type ApproveOpeningBalancesInput = z.infer<typeof ApproveOpeningBalancesInputSchema>;
export type ApproveOpeningBalancesOutput = z.infer<typeof ApproveOpeningBalancesOutputSchema>;
