import { z } from "zod";
const fields = {
  enabled: z.boolean(),
  subject: z.string().trim().min(1).max(200),
  dueDays: z.number().int().min(1).max(30),
};
export const CrmFollowUpRuleSchema = z
  .object({
    ...fields,
    version: z.number().int().nonnegative(),
    ownerUserId: z.string().nullable(),
    approvedAt: z.string().datetime().nullable(),
  })
  .strict();
export type CrmFollowUpRule = z.infer<typeof CrmFollowUpRuleSchema>;
export const SetCrmFollowUpRuleSchema = z
  .object({
    ...fields,
    expectedVersion: z.number().int().nonnegative(),
    confirmed: z.literal(true),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export type SetCrmFollowUpRule = z.infer<typeof SetCrmFollowUpRuleSchema>;
export const CrmDealTransitionFactSchema = z.object({
  dealId: z.string().min(1),
  pipelineId: z.string().min(1).optional(),
  fromStageId: z.string().nullable().optional(),
  stageId: z.string().optional(),
  status: z.enum(["OPEN", "WON", "LOST"]).optional(),
  version: z.number().int().nonnegative().optional(),
  workspaceId: z.string().min(1).optional(),
  occurredAt: z.string().datetime().optional(),
});
export const CrmFollowUpRuleFactSchema = z
  .object({
    workspaceId: z.string().min(1),
    version: z.number().int().positive(),
    enabled: z.boolean(),
  })
  .strict();
export const CrmFollowUpTriggeredFactSchema = z
  .object({
    workspaceId: z.string().min(1),
    dealId: z.string().min(1),
    activityId: z.string().min(1),
    dealVersion: z.number().int().nonnegative(),
    policyVersion: z.number().int().positive(),
  })
  .strict();
