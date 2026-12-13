import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";

export const VendorBillReviewRouteSchema = z.object({
  policyId: z.string().trim().min(1).max(100).nullable(),
});
export const VendorBillReviewActionSchema = z.enum([
  "SUBMIT",
  "APPROVE",
  "RETURN",
  "REJECT",
  "WITHDRAW",
]);
export const VendorBillReviewCommandSchema = z.object({
  action: VendorBillReviewActionSchema,
  billRevision: utcInstantSchema,
  submissionId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().min(1).max(500).optional(),
});

export const VendorBillReviewEntrySchema = z.object({
  id: z.string().uuid(),
  submissionId: z.string().uuid(),
  policyId: z.string(),
  userId: z.string(),
  reviewerUserId: z.string(),
  billRevision: utcInstantSchema,
  action: VendorBillReviewActionSchema,
  at: utcInstantSchema,
  reason: z.string().optional(),
});

const scheduleRevisionSchema = z.string().min(1).max(64);

export const ExternalBillScheduleSchema = z.object({
  scheduledDate: localDateSchema,
  evidenceRef: z.string().trim().min(1).max(150),
  revision: scheduleRevisionSchema.optional(),
});

export const ExternalBillScheduleCommandSchema = ExternalBillScheduleSchema.omit({
  revision: true,
}).extend({
  billRevision: utcInstantSchema,
  expectedScheduleRevision: scheduleRevisionSchema.nullable().optional(),
});

export const VendorBillReviewSchema = z.object({
  billRevision: utcInstantSchema,
  routePolicyId: z.string().nullable(),
  actions: z.array(VendorBillReviewActionSchema),
  history: z.array(VendorBillReviewEntrySchema),
  managerWithdrawal: z.boolean().optional(),
  externalSchedule: ExternalBillScheduleSchema.nullable(),
  mayRecordSchedule: z.boolean(),
  settlement: z.enum([
    "UNAPPROVED",
    "OUTSTANDING",
    "SCHEDULED_EXTERNALLY",
    "PARTIAL",
    "SETTLED",
    "VOID",
  ]),
  accounted: z.boolean(),
});

export type VendorBillReviewCommand = z.infer<typeof VendorBillReviewCommandSchema>;
export type VendorBillReview = z.infer<typeof VendorBillReviewSchema>;
export type VendorBillReviewEntry = z.infer<typeof VendorBillReviewEntrySchema>;
export type ExternalBillSchedule = z.infer<typeof ExternalBillScheduleSchema>;
export type ExternalBillScheduleCommand = z.infer<typeof ExternalBillScheduleCommandSchema>;
