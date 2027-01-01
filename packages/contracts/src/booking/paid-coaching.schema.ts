import { z } from "zod";
import {
  CoachingPaymentStatusSchema,
  CoachingSessionStatusSchema,
  CoachingQuestionnaireTemplateSchema,
  type CoachingQuestionnaireTemplate,
} from "../coaching/coaching.types";
import { BookingHoldStatusSchema, BookingStatusSchema } from "./booking.types";
import { GuestMeetingSchema, MeetingLinkSchema } from "./appointment-meeting.schema";
import {
  PublicBookingAvailabilityOutputSchema,
  PublicBookingTimeSlotSchema,
} from "./public-booking.schema";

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
    meetingUrl: MeetingLinkSchema.optional(),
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

/** One agreement and one payment for several sessions. The service price covers the programme. */
export const PaidCoachingProgrammeSchema = z
  .object({
    sessionCount: z.number().int().min(2).max(52),
    intervalWeeks: z.number().int().min(1).max(4),
  })
  .strict();

export type PaidCoachingProgramme = z.infer<typeof PaidCoachingProgrammeSchema>;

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
    programme: PaidCoachingProgrammeSchema.optional(),
    /** Lets clients ask questions about their own sessions and answers. Off unless enabled. */
    clientAssistant: z.boolean().optional(),
  })
  .strict();

export type PaidCoachingPolicy = z.infer<typeof PaidCoachingPolicySchema>;

export const ApprovedPaidCoachingPolicySchema = PaidCoachingPolicySchema.extend({
  signRoleId: z.string().min(1),
  approvedByUserId: z.string().min(1),
  coachUserId: z.string().min(1),
});

export type ApprovedPaidCoachingPolicy = z.infer<typeof ApprovedPaidCoachingPolicySchema>;

export const PaidCoachingPolicyOutputSchema = z.object({
  policy: ApprovedPaidCoachingPolicySchema.nullable(),
  appointmentPreparationEnabled: z.boolean().default(false),
});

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

const hasRequiredOptions = (template: CoachingQuestionnaireTemplate) =>
  template.questions.every(
    (question) =>
      !question.required ||
      !["single_select", "multi_select"].includes(question.type) ||
      (question.options.length > 0 && question.options.every((option) => option.value.trim()))
  );

export const SavePaidCoachingPolicySchema = PaidCoachingPolicySchema.superRefine((policy, ctx) => {
  for (const kind of ["prep", "debrief"] as const) {
    const template = policy[kind]?.template;
    if (template && !hasRequiredOptions(template)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [kind, "template", "questions"],
        message: "Required choice questions need nonempty options.",
      });
    }
  }
});

export const PaidCoachingOfferOutputSchema = z.object({
  name: z.string(),
  currency: z.string(),
  priceCents: z.number().int().positive(),
  durationMinutes: z.number().int().positive(),
  signatureDeadlineMinutesBeforeStart: z.number().int().positive(),
  refundPolicy: z.literal("FULL_REFUND"),
  programme: PaidCoachingProgrammeSchema.optional(),
});

export const PaidCoachingAvailabilityOutputSchema = PublicBookingAvailabilityOutputSchema.extend({
  timeSlots: z.array(PublicBookingTimeSlotSchema.extend({ sessionStartAt: z.string().datetime() })),
});

export const PaidCoachingCheckoutOutputSchema = z.object({
  engagementId: z.string().min(1),
  paymentId: z.string().min(1),
  checkoutUrl: z
    .string()
    .url()
    .refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password;
      } catch {
        return false;
      }
    }, "Expected an HTTPS checkout URL."),
});

export const PaidCoachingReceiptOutputSchema = z.object({
  paymentStatus: z.union([CoachingPaymentStatusSchema, z.literal("refunded")]),
  bookingStatus: BookingHoldStatusSchema,
  signatureDeadline: z.string().datetime(),
  refundStatus: z.enum(["requested", "completed", "needs_attention"]).nullish(),
  meeting: GuestMeetingSchema.optional(),
  appointment: z
    .object({
      status: BookingStatusSchema,
      startAt: z.string().datetime(),
      endAt: z.string().datetime(),
    })
    .optional(),
  programme: z
    .object({
      sessionCount: z.number().int().positive(),
      sessions: z.array(
        z.object({
          sequenceNo: z.number().int().positive(),
          startAt: z.string().datetime(),
          endAt: z.string().datetime(),
          status: CoachingSessionStatusSchema,
        })
      ),
    })
    .optional(),
});

export const PaidCoachingVerificationOutputSchema = z.object({ sent: z.boolean() });

export type PaidCoachingReceipt = z.infer<typeof PaidCoachingReceiptOutputSchema>;
