import { z } from "zod";

export const PaidCoachingPolicySchema = z
  .object({
    resourceId: z.string().trim().min(1).max(200),
    signTemplateId: z.string().uuid(),
    signTemplateRevision: z.number().int().positive(),
    signConsent: z.string().trim().min(1).max(2000),
    signatureDeadlineMinutesBeforeStart: z.number().int().positive().max(43200),
    refundPolicy: z.literal("FULL_REFUND"),
    autoSendAfterPayment: z.boolean(),
  })
  .strict();

export type PaidCoachingPolicy = z.infer<typeof PaidCoachingPolicySchema>;

export const ApprovedPaidCoachingPolicySchema = PaidCoachingPolicySchema.extend({
  signRoleId: z.string().min(1),
  approvedByUserId: z.string().min(1),
  coachUserId: z.string().min(1),
});

export type ApprovedPaidCoachingPolicy = z.infer<typeof ApprovedPaidCoachingPolicySchema>;

export const PaidCoachingServiceSnapshotSchema = ApprovedPaidCoachingPolicySchema.extend({
  serviceId: z.string().min(1),
  serviceName: z.string(),
  priceCents: z.number().int().positive().max(99_999_999),
  currency: z.string().regex(/^[A-Z]{3}$/),
  durationMinutes: z.number().int().positive(),
  bufferBeforeMinutes: z.number().int().nonnegative(),
  bufferAfterMinutes: z.number().int().nonnegative(),
});

export type PaidCoachingServiceSnapshot = z.infer<typeof PaidCoachingServiceSnapshotSchema>;
