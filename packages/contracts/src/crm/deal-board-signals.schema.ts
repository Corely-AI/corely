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

export const CRM_DEAL_INACTIVITY_MS = 10 * 24 * 60 * 60 * 1000;

export function getDealBoardAttention(
  activity: Pick<NonNullable<DealBoardSignal["activity"]>, "lastAt"> & { nextDueAt: string | null },
  dealCreatedAt: string,
  now: number
) {
  const lastRecordedAt = activity.lastAt ?? dealCreatedAt;
  return {
    overdue: Boolean(activity.nextDueAt && Date.parse(activity.nextDueAt) < now),
    inactive: now - Date.parse(lastRecordedAt) > CRM_DEAL_INACTIVITY_MS,
  };
}
