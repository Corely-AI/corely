import { z } from "zod";

export const MeetingLinkSchema = z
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
  }, "Enter an HTTPS meeting link.");

const meetingProviderSchema = z.enum(["manual", "google_meet"]);

export const AppointmentMeetingSchema = z.object({
  provider: meetingProviderSchema,
  joinUrl: MeetingLinkSchema,
});

export const GuestMeetingSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("waiting_for_link") }),
  z.object({ status: z.literal("waiting_for_preparation") }),
  z.object({ status: z.literal("unavailable") }),
  AppointmentMeetingSchema.extend({ status: z.literal("ready") }),
]);

export const BookingMeetingOutputSchema = z.object({
  meeting: AppointmentMeetingSchema.nullable(),
  canEdit: z.boolean(),
  google: z.enum(["unavailable", "connect", "connected"]),
  googleEmail: z.string().email().nullable(),
  googlePending: z.boolean(),
  scheduleNeedsUpdate: z.boolean(),
});

export const SaveBookingMeetingSchema = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("manual"), joinUrl: MeetingLinkSchema }).strict(),
  z.object({ provider: z.literal("google_meet") }).strict(),
]);

export const StartMeetingGoogleConnectionOutputSchema = z.object({
  url: z.string().url(),
  browserProof: z.string().min(1),
});

export const CompleteMeetingGoogleConnectionInputSchema = z.object({
  ticket: z.string().min(1).max(8192),
  browserProof: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export const MEETING_GOOGLE_TICKET_PARAM = "meeting-google-ticket";
export const MEETING_GOOGLE_RESULT_PARAM = "meeting-google-result";

export type AppointmentMeeting = z.infer<typeof AppointmentMeetingSchema>;
export type GuestMeeting = z.infer<typeof GuestMeetingSchema>;
export type BookingMeetingOutput = z.infer<typeof BookingMeetingOutputSchema>;
export type SaveBookingMeetingInput = z.infer<typeof SaveBookingMeetingSchema>;
