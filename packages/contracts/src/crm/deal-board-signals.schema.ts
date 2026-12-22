import { z } from "zod";
import { utcInstantSchema } from "../shared/local-date.schema";
import { DealPipelineIdSchema } from "./pipeline.types";

export const DealBoardSignalsInputSchema = z.object({
  pipelineId: DealPipelineIdSchema,
  dealIds: z.array(z.string().min(1).max(120)).min(1).max(100),
});

export const DealBoardSignalsOutputSchema = z.object({
  items: z.array(
    z.object({
      dealId: z.string(),
      customerName: z.string().nullable(),
      activity: z
        .object({
          next: z
            .object({
              subject: z.string(),
              dueAt: utcInstantSchema,
            })
            .nullable(),
          lastAt: utcInstantSchema.nullable(),
        })
        .nullable(),
    })
  ),
});

export type DealBoardSignalsInput = z.infer<typeof DealBoardSignalsInputSchema>;
export type DealBoardSignal = z.infer<typeof DealBoardSignalsOutputSchema>["items"][number];
