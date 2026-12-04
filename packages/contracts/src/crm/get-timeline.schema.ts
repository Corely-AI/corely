import { z } from "zod";
import { TimelineItemSchema } from "./activity.types";

export const CrmTimelineFilterSchema = z.enum([
  "ALL",
  "NOTE",
  "TASK",
  "CALL",
  "MEETING",
  "COMMUNICATION",
  "STAGE",
]);
export type CrmTimelineFilter = z.infer<typeof CrmTimelineFilterSchema>;

export const GetTimelineInputSchema = z.object({
  filter: CrmTimelineFilterSchema.optional(),
  entityType: z.enum(["party", "deal", "lead"]),
  entityId: z.string(),
  cursor: z.string().optional(),
  limit: z.number().int().positive().max(100).default(50),
  includeRelatedDeals: z.boolean().optional(),
  includePartyRecords: z.boolean().optional(),
});

export const GetTimelineOutputSchema = z.object({
  items: z.array(TimelineItemSchema),
  nextCursor: z.string().nullable().optional(),
});

export type GetTimelineInput = z.infer<typeof GetTimelineInputSchema>;
export type GetTimelineOutput = z.infer<typeof GetTimelineOutputSchema>;
