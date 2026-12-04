import { z } from "zod";
import { DealDtoSchema } from "./deal.types";

export const MarkDealWonInputSchema = z.object({
  dealId: z.string(),
  expectedVersion: z.number().int().nonnegative().optional(),
});

export const MarkDealWonOutputSchema = z.object({
  deal: DealDtoSchema,
});

export type MarkDealWonInput = z.infer<typeof MarkDealWonInputSchema>;
export type MarkDealWonOutput = z.infer<typeof MarkDealWonOutputSchema>;
