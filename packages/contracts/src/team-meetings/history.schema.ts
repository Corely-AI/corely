import { z } from "zod";
import {
  TEAM_MEETINGS_LIMITS,
  TeamMeetingInstantSchema,
  TeamMeetingPersonSchema,
  TeamMeetingStaffIdSchema,
} from "./common.schema";
import { MeetingActionViewSchema, TeamMeetingStatusSchema } from "./decision.schema";

/**
 * Search over the decisions of the meetings the reader may open. The date range is on the
 * meeting's start: `from` is inclusive, `to` is exclusive.
 */
export const SearchMeetingDecisionsQuerySchema = z
  .object({
    q: z.string().trim().max(TEAM_MEETINGS_LIMITS.searchMax).default(""),
    from: TeamMeetingInstantSchema.optional(),
    to: TeamMeetingInstantSchema.optional(),
    /** Only meetings this staff member took part in. */
    participantStaffId: TeamMeetingStaffIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(TEAM_MEETINGS_LIMITS.pageSizeMax).default(25),
  })
  .strict()
  .refine((value) => !value.from || !value.to || value.from < value.to, {
    message: "The start of the range must be before its end",
    path: ["to"],
  });

export const MeetingDecisionHitSchema = z
  .object({
    decisionId: z.string().uuid(),
    meetingId: z.string().uuid(),
    meetingTitle: z.string(),
    meetingStartsAt: z.string().datetime(),
    meetingStatus: TeamMeetingStatusSchema,
    agendaItemId: z.string().uuid(),
    agendaItemTitle: z.string(),
    text: z.string(),
    recordedBy: TeamMeetingPersonSchema.nullable(),
    recordedAt: z.string().datetime(),
    /** The entry this one corrects, when it is a correction. */
    correctsDecisionId: z.string().uuid().nullable(),
    /** The latest entry that corrects this one, so a reader does not rely on outdated text. */
    correctedByDecisionId: z.string().uuid().nullable(),
  })
  .strict();

export const MeetingDecisionSearchSchema = z
  .object({
    items: z.array(MeetingDecisionHitSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
  })
  .strict();

/**
 * The follow-up that is still open from the meeting this one was copied from. `previous` is
 * null when there is no earlier meeting, it was deleted, or the reader may not open it.
 */
export const MeetingPreviousActionsSchema = z
  .object({
    previous: z
      .object({
        meetingId: z.string().uuid(),
        title: z.string(),
        startsAt: z.string().datetime(),
      })
      .strict()
      .nullable(),
    /** Actions whose task is still open, as Tasks reports it now. */
    items: z.array(MeetingActionViewSchema),
    /** Actions the reader cannot see in Tasks; their state is unknown to them. */
    unavailableCount: z.number().int().nonnegative(),
  })
  .strict();

export type SearchMeetingDecisionsQuery = z.infer<typeof SearchMeetingDecisionsQuerySchema>;
export type MeetingDecisionHit = z.infer<typeof MeetingDecisionHitSchema>;
export type MeetingDecisionSearch = z.infer<typeof MeetingDecisionSearchSchema>;
export type MeetingPreviousActions = z.infer<typeof MeetingPreviousActionsSchema>;
