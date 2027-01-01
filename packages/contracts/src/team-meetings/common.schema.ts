import { z } from "zod";

/**
 * Runtime app id and permission keys of the internal meeting notes module. "Team meetings" are
 * internal staff meetings with an agenda. They are not Booking appointment meeting links, CRM
 * meeting facts or the OpenBuk day agenda.
 */
export const TEAM_MEETINGS_APP_ID = "team-meetings";
export const TeamMeetingsPermissions = {
  /** Create meetings and read the meetings one takes part in. */
  participate: "team-meetings.participate",
  /** Read and change every meeting of the workspace. */
  manage: "team-meetings.manage",
} as const;
export type TeamMeetingsPermission =
  (typeof TeamMeetingsPermissions)[keyof typeof TeamMeetingsPermissions];

/** Bounded sizes for one workspace's meeting records (ext.kv documents). */
export const TEAM_MEETINGS_LIMITS = {
  /** A compact record: a larger history needs a dedicated store and a separate decision. */
  meetingsPerWorkspace: 2000,
  participantsPerMeeting: 50,
  agendaItemsPerMeeting: 50,
  decisionsPerMeeting: 200,
  actionsPerMeeting: 100,
  decisionTextMax: 2000,
  /** Sent minutes are kept with the meeting, so both their size and their number are bounded. */
  minutesTextMax: 8000,
  minutesPerMeeting: 10,
  /** Bounds on what one assistance draft may return. */
  draftItemsMax: 20,
  draftNotesMax: 500,
  draftExcerptMax: 300,
  titleMax: 160,
  itemTitleMax: 200,
  notesMax: 4000,
  searchMax: 120,
  pageSizeMax: 100,
} as const;

export const TeamMeetingsIdempotencyKeyPattern = /^[\w-]{1,160}$/;
/** Expected meeting version for optimistic concurrency. */
export const TeamMeetingExpectedVersionSchema = z.number().int().positive();
export const TeamMeetingStaffIdSchema = z.string().uuid();

/** An instant, normalized to UTC. */
export const TeamMeetingInstantSchema = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)), "Invalid time offset")
  .transform((value) => new Date(value).toISOString())
  .pipe(z.string().datetime());

/** A staff profile as shown on a meeting; People stays the owner of the profile. */
export const TeamMeetingPersonSchema = z
  .object({
    staffId: TeamMeetingStaffIdSchema,
    displayName: z.string(),
    /** The profile was archived in People or no longer exists. */
    archived: z.boolean(),
  })
  .strict();
export type TeamMeetingPerson = z.infer<typeof TeamMeetingPersonSchema>;
