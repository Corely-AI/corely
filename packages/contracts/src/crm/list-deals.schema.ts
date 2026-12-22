import { z } from "zod";
import { DealDtoSchema } from "./deal.types";
import { DealPipelineIdSchema } from "./pipeline.types";
import { DealSortFieldSchema, DealTableFiltersSchema } from "./deal-table.schema";

export const ListDealsInputSchema = z.object({
  partyId: z.string().optional(),
  ...DealTableFiltersSchema.shape,
  pipelineId: DealPipelineIdSchema.optional(),
  cursor: z.string().optional(),
  boardOrder: z.boolean().optional(),
  sortBy: DealSortFieldSchema.optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  limit: z.number().int().positive().max(100).optional(),
});

export const ListDealsOutputSchema = z.object({
  items: z.array(DealDtoSchema),
  nextCursor: z.string().nullable().optional(),
});

export type ListDealsInput = z.infer<typeof ListDealsInputSchema>;
export type ListDealsOutput = z.infer<typeof ListDealsOutputSchema>;
