import { z } from "zod";
import { utcInstantSchema } from "../shared/local-date.schema";
import { CoachingPaymentStatusSchema } from "./coaching.types";

export const CoachingClientHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const CoachingClientAppointmentSchema = z.object({
  sessionId: z.string(),
  engagementId: z.string(),
  title: z.string(),
  /** Present when the appointment belongs to a programme. */
  programme: z
    .object({
      sequenceNo: z.number().int().positive(),
      sessionCount: z.number().int().positive(),
    })
    .optional(),
  startAt: utcInstantSchema,
  endAt: utcInstantSchema,
  status: z.enum([
    "awaiting_payment",
    "awaiting_signature",
    "confirmed",
    "preparation_due",
    "ready_for_session",
    "released",
    "completed",
  ]),
  paymentStatus: CoachingPaymentStatusSchema.or(z.literal("refunded")),
  signatureDeadline: utcInstantSchema.nullable(),
  bookingId: z.string().nullable(),
  invoiceId: z.string().nullable(),
  hasPreparationResponse: z.boolean().optional(),
  signRequestId: z.string().nullable(),
  privateNote: z.string().nullable(),
  debriefStatus: z.enum(["pending", "submitted"]).nullable(),
});

export const CoachingClientHistorySchema = z.object({
  nextAppointment: CoachingClientAppointmentSchema.nullable(),
  appointments: z.array(CoachingClientAppointmentSchema),
  hasNextPage: z.boolean(),
});

export type CoachingClientAppointment = z.infer<typeof CoachingClientAppointmentSchema>;
export type CoachingClientHistory = z.infer<typeof CoachingClientHistorySchema>;

export const CoachingPrepDownloadSchema = z.object({ url: z.string().url() });
