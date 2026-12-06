import { z } from "zod";
import { CoachingQuestionnaireTemplateSchema } from "../coaching/coaching.types";

export const PaidCoachingPreparationSchema = z
  .object({
    template: CoachingQuestionnaireTemplateSchema.extend({
      questions: CoachingQuestionnaireTemplateSchema.shape.questions.removeDefault().min(1).max(25),
    }).refine(
      ({ questions }) => new Set(questions.map(({ key }) => key)).size === questions.length,
      "Question keys must be distinct."
    ),
    hoursBeforeSession: z.number().int().min(1).max(720),
    emailSubject: z.string().trim().min(1).max(140),
    emailBody: z.string().trim().min(1).max(3000),
    meetingUrl: z
      .string()
      .trim()
      .max(2048)
      .url()
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === "https:" && !url.username && !url.password;
        } catch {
          return false;
        }
      }, "Enter an HTTPS meeting URL."),
  })
  .strict();

export type PaidCoachingPreparation = z.infer<typeof PaidCoachingPreparationSchema>;
export const PaidCoachingDebriefSchema = z
  .object({
    template: CoachingQuestionnaireTemplateSchema.refine((value) => {
      const keys = new Set(value.questions.map(({ key }) => key));
      return (
        value.questions.length >= 1 &&
        value.questions.length <= 20 &&
        keys.size === value.questions.length
      );
    }),
    delayMinutes: z.number().int().min(0).max(10_080),
    emailSubject: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/),
    emailBody: z.string().trim().min(1).max(4000),
  })
  .strict();

export type PaidCoachingDebrief = z.infer<typeof PaidCoachingDebriefSchema>;

export const PaidCoachingPolicySchema = z
  .object({
    resourceId: z.string().trim().min(1).max(200),
    signTemplateId: z.string().uuid(),
    signTemplateRevision: z.number().int().positive(),
    signConsent: z.string().trim().min(1).max(2000),
    signatureDeadlineMinutesBeforeStart: z.number().int().positive().max(43200),
    refundPolicy: z.literal("FULL_REFUND"),
    autoSendAfterPayment: z.boolean(),
    prep: PaidCoachingPreparationSchema.optional(),
    debrief: PaidCoachingDebriefSchema.optional(),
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
