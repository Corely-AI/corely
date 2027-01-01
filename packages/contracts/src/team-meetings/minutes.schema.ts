import { z } from "zod";
import {
  TEAM_MEETINGS_LIMITS,
  TeamMeetingExpectedVersionSchema,
  TeamMeetingPersonSchema,
  TeamMeetingStaffIdSchema,
} from "./common.schema";

/** Minutes as they were sent: the exact text a person approved, and who was notified. */
export const MeetingMinutesRecordSchema = z
  .object({
    id: z.string().uuid(),
    text: z.string().min(1).max(TEAM_MEETINGS_LIMITS.minutesTextMax),
    sentAt: z.string().datetime(),
    sentByStaffId: TeamMeetingStaffIdSchema.nullable(),
    sentByUserId: z.string().min(1),
    recipientStaffIds: z
      .array(TeamMeetingStaffIdSchema)
      .max(TEAM_MEETINGS_LIMITS.participantsPerMeeting),
  })
  .strict();

/**
 * Sends the given text. There is no recipient field on purpose: the server sends to the
 * participants of the meeting and to nobody else.
 */
export const SendMeetingMinutesSchema = z
  .object({
    text: z.string().trim().min(1).max(TEAM_MEETINGS_LIMITS.minutesTextMax),
    expectedVersion: TeamMeetingExpectedVersionSchema,
  })
  .strict();

export const MeetingMinutesViewSchema = MeetingMinutesRecordSchema.omit({
  sentByStaffId: true,
  sentByUserId: true,
  recipientStaffIds: true,
})
  .extend({
    sentBy: TeamMeetingPersonSchema.nullable(),
    recipients: z.array(TeamMeetingPersonSchema),
  })
  .strict();

export const MeetingMinutesNotReachedReasonSchema = z.enum(["archived", "no-account", "no-access"]);

/** What a reader sees before and after sending: who would be notified, and what was sent. */
export const MeetingMinutesOverviewSchema = z
  .object({
    meetingVersion: z.number().int().positive(),
    /** Participants who would be notified if the minutes were sent now. */
    recipients: z.array(TeamMeetingPersonSchema),
    /** Participants who cannot be notified, so the sender can tell them another way. */
    notReached: z.array(
      z
        .object({ person: TeamMeetingPersonSchema, reason: MeetingMinutesNotReachedReasonSchema })
        .strict()
    ),
    sent: z.array(MeetingMinutesViewSchema),
    access: z
      .object({
        /** The organizer or a meeting manager, once the meeting is closed. */
        canSend: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type MeetingMinutesRecord = z.infer<typeof MeetingMinutesRecordSchema>;
export type SendMeetingMinutes = z.infer<typeof SendMeetingMinutesSchema>;
export type MeetingMinutesView = z.infer<typeof MeetingMinutesViewSchema>;
export type MeetingMinutesNotReachedReason = z.infer<typeof MeetingMinutesNotReachedReasonSchema>;
export type MeetingMinutesOverview = z.infer<typeof MeetingMinutesOverviewSchema>;
