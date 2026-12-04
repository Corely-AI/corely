import { z } from "zod";
import { DealPipelineIdSchema } from "./pipeline.types";
const cents = z.number().int().safe().nullable();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const CrmReportQuerySchema = z
  .object({
    pipelineId: DealPipelineIdSchema.default("default"),
    from: z
      .string()
      .datetime()
      .transform((value) => new Date(value).toISOString()),
    to: z
      .string()
      .datetime()
      .transform((value) => new Date(value).toISOString()),
    ownerUserId: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine(
    (value) =>
      Date.parse(value.to) > Date.parse(value.from) &&
      Date.parse(value.to) - Date.parse(value.from) <= 366 * 86400000,
    "Use a range of up to 366 days"
  );
export type CrmReportQuery = z.infer<typeof CrmReportQuerySchema>;
const amount = z
  .object({
    count: z.number().int().nonnegative(),
    valueCents: cents,
    missingAmounts: z.number().int().nonnegative(),
    overflow: z.boolean(),
  })
  .strict();
export const CrmDealReportSourceSchema = z
  .object({
    dealId: z.string().min(1),
    title: z.string().max(300),
    version: z.number().int().nonnegative(),
    currency: z.string().max(20),
    amountCents: cents,
    sourceVersion: digest,
    lastRecordedAt: z.string().datetime(),
    retrievedAt: z.string().datetime(),
    path: z.string().startsWith("/crm/deals/").max(500),
  })
  .strict();
export type CrmDealReportSource = z.infer<typeof CrmDealReportSourceSchema>;
export const CrmOperationalReportSchema = z
  .object({
    query: CrmReportQuerySchema,
    retrievedAt: z.string().datetime(),
    sourceVersion: digest,
    pipelineName: z.string(),
    pipelineVersion: z.number().int().nonnegative(),
    totals: z
      .object({
        created: z.number().int().nonnegative(),
        won: z.number().int().nonnegative(),
        lost: z.number().int().nonnegative(),
        currentOpen: z.number().int().nonnegative(),
        overdueTasks: z.number().int().nonnegative(),
        winRate: z.number().min(0).max(1).nullable(),
      })
      .strict(),
    currencies: z
      .array(
        z
          .object({
            currency: z.string().max(20),
            created: amount,
            won: amount,
            lost: amount,
            currentOpen: amount,
          })
          .strict()
      )
      .max(17577),
    stages: z
      .array(
        z
          .object({ id: z.string(), name: z.string(), currentOpen: z.number().int().nonnegative() })
          .strict()
      )
      .max(100),
    inactiveDeals: z.array(CrmDealReportSourceSchema).max(10),
    hasMoreInactive: z.boolean(),
  })
  .strict();
export type CrmOperationalReport = z.infer<typeof CrmOperationalReportSchema>;
export const CrmFollowUpSelectionSchema = z
  .object({
    dealId: z.string().min(1).max(200),
    subject: z.string().trim().min(1).max(300),
    dueAt: z.string().datetime(),
  })
  .strict();
export const CrmFollowUpProposalSchema = CrmFollowUpSelectionSchema.extend({
  action: z.literal("createCrmFollowUp"),
  proposalId: z.string().uuid(),
  title: z.string().max(300),
  sourceVersion: digest,
  retrievedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  proof: digest,
}).strict();
export type CrmFollowUpProposal = z.infer<typeof CrmFollowUpProposalSchema>;
export const ApplyCrmFollowUpSchema = z
  .object({ proposal: CrmFollowUpProposalSchema, confirmed: z.literal(true) })
  .strict();
export const CrmFollowUpResultSchema = z
  .object({
    activityId: z.string().min(1),
    dealId: z.string().min(1),
    subject: z.string(),
    dueAt: z.string().datetime(),
    path: z.string().startsWith("/crm/deals/"),
  })
  .strict();
export const CrmOperationalTools = {
  report: "crm_getOperationalReport",
  propose: "crm_proposeFollowUp",
  apply: "crm_applyFollowUp",
} as const;
