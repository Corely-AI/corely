import { CurrencyCodeSchema } from "../money/currency.schema";
import { z } from "zod";
import { DealDtoSchema } from "./deal.types";
import { DealPipelineIdSchema } from "./pipeline.types";

export const CreateDealInputSchema = z.object({
  idempotencyKey: z.string().min(1).max(200).optional(),
  title: z.string().min(1),
  partyId: z.string(),
  companyId: z.string().min(1).optional(),
  stageId: z.string().optional(),
  pipelineId: DealPipelineIdSchema.optional(),
  amountCents: z.number().int().optional(),
  currency: CurrencyCodeSchema.default("EUR"),
  expectedCloseDate: z.string().optional(), // ISO date string (YYYY-MM-DD)
  probability: z.number().int().min(0).max(100).optional(),
  ownerUserId: z.string().optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

export const CreateDealOutputSchema = z.object({
  deal: DealDtoSchema,
});

export type CreateDealInput = z.infer<typeof CreateDealInputSchema>;
export type CreateDealOutput = z.infer<typeof CreateDealOutputSchema>;
