import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { DealPipelineIdSchema } from "./pipeline.types";

export const DealBoardGuidanceInputSchema = z.object({
  dealId: z.string().min(1).max(120),
  pipelineId: DealPipelineIdSchema,
});

export const DealBoardGuidanceActionSchema = z.enum([
  "checkIn",
  "confirmNextStep",
  "confirmCloseDate",
]);

export const DealBoardGuidanceSchema = z.object({
  checkedAt: utcInstantSchema,
  expectedCloseDate: localDateSchema.nullable(),
  dealCreatedAt: utcInstantSchema.optional(),
  activity: z
    .object({
      lastAt: utcInstantSchema.nullable(),
      nextDueAt: utcInstantSchema.nullable(),
    })
    .nullable(),
  overdue: z.boolean(),
  inactive: z.boolean(),
  suggestion: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ready"), action: DealBoardGuidanceActionSchema }),
    z.object({
      status: z.enum([
        "disabled",
        "unavailable",
        "insufficientEvidence",
        "hasFollowUp",
        "readOnly",
      ]),
    }),
  ]),
});

export type DealBoardGuidanceInput = z.infer<typeof DealBoardGuidanceInputSchema>;
export type DealBoardGuidance = z.infer<typeof DealBoardGuidanceSchema>;
