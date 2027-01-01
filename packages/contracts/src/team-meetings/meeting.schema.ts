import { z } from "zod";
import { MeetingMinutesRecordSchema } from "./minutes.schema";
import {
  TEAM_MEETINGS_LIMITS,
  TeamMeetingExpectedVersionSchema,
  TeamMeetingInstantSchema,
  TeamMeetingPersonSchema,
  TeamMeetingStaffIdSchema,
} from "./common.schema";
import {
  MeetingActionSchema,
  MeetingDecisionSchema,
  TeamMeetingStatusSchema,
} from "./decision.schema";

const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable();

/**
 * A pointer to a record owned elsewhere. Only the identifier is stored; Knowledge and Documents
 * keep the content and decide on every read whether the reader may open it.
 */
export const AgendaLinkKindSchema = z.enum(["procedure", "document"]);
export const AgendaLinkSchema = z
  .object({
    kind: AgendaLinkKindSchema,
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/),
  })
  .strict();

/** `PROPOSED` items were suggested by a participant and wait for the organizer. */
export const AgendaItemStateSchema = z.enum(["PROPOSED", "ACCEPTED"]);

const agendaItemFields = {
  title: z.string().trim().min(1).max(TEAM_MEETINGS_LIMITS.itemTitleMax),
  /** A participant of the meeting who leads the item. */
  ownerStaffId: TeamMeetingStaffIdSchema.nullable(),
  notes: optionalText(TEAM_MEETINGS_LIMITS.notesMax),
  link: AgendaLinkSchema.nullable(),
};

export const AgendaItemSchema = z
  .object({
    id: z.string().uuid(),
    ...agendaItemFields,
    state: AgendaItemStateSchema,
    /** Finished items are left behind when the meeting is copied. */
    done: z.boolean(),
    /** Staff profile of the person who added the item; null for a manager without one. */
    addedByStaffId: TeamMeetingStaffIdSchema.nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

const meetingFields = {
  title: z.string().trim().min(1).max(TEAM_MEETINGS_LIMITS.titleMax),
  startsAt: TeamMeetingInstantSchema,
  durationMinutes: z.number().int().min(5).max(480).nullable(),
  organizerStaffId: TeamMeetingStaffIdSchema,
  /** Staff who attend. The organizer is always a participant. */
  participantStaffIds: z
    .array(TeamMeetingStaffIdSchema)
    .max(TEAM_MEETINGS_LIMITS.participantsPerMeeting)
    .refine((ids) => new Set(ids).size === ids.length, "Each participant may appear once"),
};

/** The stored meeting record: details, participants and the ordered agenda. */
export const TeamMeetingSchema = z
  .object({
    id: z.string().uuid(),
    workspaceId: z.string().min(1),
    version: z.number().int().positive(),
    ...meetingFields,
    startsAt: z.string().datetime(),
    agenda: z.array(AgendaItemSchema).max(TEAM_MEETINGS_LIMITS.agendaItemsPerMeeting),
    /** The meeting this one was copied from, when it continues a series. */
    previousMeetingId: z.string().uuid().nullable(),
    /** Records written before decisions existed have none of the fields below. */
    status: TeamMeetingStatusSchema.default("OPEN"),
    closedAt: z.string().datetime().nullable().default(null),
    decisions: z
      .array(MeetingDecisionSchema)
      .max(TEAM_MEETINGS_LIMITS.decisionsPerMeeting)
      .default([]),
    actions: z.array(MeetingActionSchema).max(TEAM_MEETINGS_LIMITS.actionsPerMeeting).default([]),
    /** Minutes that were sent to the participants, oldest first. */
    minutes: z
      .array(MeetingMinutesRecordSchema)
      .max(TEAM_MEETINGS_LIMITS.minutesPerMeeting)
      .default([]),
    createdByUserId: z.string().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const CreateTeamMeetingSchema = z
  .object({
    ...meetingFields,
    durationMinutes: meetingFields.durationMinutes.default(null),
    participantStaffIds: meetingFields.participantStaffIds.default([]),
  })
  .strict();
export const UpdateTeamMeetingSchema = z
  .object({ ...meetingFields, expectedVersion: TeamMeetingExpectedVersionSchema })
  .strict();
/** Starts the next meeting of a series with the same people and the unfinished items. */
export const CopyTeamMeetingSchema = z
  .object({
    startsAt: TeamMeetingInstantSchema,
    title: meetingFields.title.optional(),
  })
  .strict();

/** Adding is append-only, so it carries no expected version. */
export const AddAgendaItemSchema = z
  .object({
    title: agendaItemFields.title,
    ownerStaffId: agendaItemFields.ownerStaffId.default(null),
    notes: agendaItemFields.notes.default(null),
    link: agendaItemFields.link.default(null),
  })
  .strict();
/**
 * `link` may be left out to keep the stored link. A reader who may not open the linked record
 * never receives its id, so they could not send it back; leaving it out lets them still edit the
 * item or mark it as done. `null` removes the link.
 */
export const UpdateAgendaItemSchema = z
  .object({
    ...agendaItemFields,
    link: agendaItemFields.link.optional(),
    done: z.boolean(),
    expectedVersion: TeamMeetingExpectedVersionSchema,
  })
  .strict();
export const AgendaItemVersionSchema = z
  .object({ expectedVersion: TeamMeetingExpectedVersionSchema })
  .strict();
/** The complete new order: every item id of the agenda, exactly once. */
export const ReorderAgendaSchema = z
  .object({
    itemIds: z.array(z.string().uuid()).max(TEAM_MEETINGS_LIMITS.agendaItemsPerMeeting),
    expectedVersion: TeamMeetingExpectedVersionSchema,
  })
  .strict();

/** A link as one reader sees it. An unreadable target reveals neither its id nor its title. */
export const AgendaLinkViewSchema = z.discriminatedUnion("status", [
  AgendaLinkSchema.extend({ status: z.literal("available"), title: z.string() }).strict(),
  z.object({ kind: AgendaLinkKindSchema, status: z.literal("unavailable") }).strict(),
]);

export const AgendaItemViewSchema = AgendaItemSchema.omit({ link: true })
  .extend({
    link: AgendaLinkViewSchema.nullable(),
    owner: TeamMeetingPersonSchema.nullable(),
    addedBy: TeamMeetingPersonSchema.nullable(),
    /** Whether this reader may edit or withdraw the item. */
    canEdit: z.boolean(),
  })
  .strict();

export const TeamMeetingAccessSchema = z
  .object({
    /** Holds the manage permission: sees and changes every meeting. */
    canManage: z.boolean(),
    /** Organizer or manager: may change details, participants and the agenda. */
    canEdit: z.boolean(),
    /** Participant or manager: may suggest agenda items. */
    canPropose: z.boolean(),
    /** Participant or manager, while the meeting is open. */
    canRecordDecisions: z.boolean(),
    /** Participant or manager, once the meeting is closed. */
    canCorrectDecisions: z.boolean(),
    /** Organizer or manager, while the meeting is open. */
    canClose: z.boolean(),
    /** Organizer or manager. Follow-up tasks stay in Tasks. */
    canDelete: z.boolean(),
    /** Organizer or manager, also once the meeting is closed. */
    canCopy: z.boolean(),
    /**
     * Whether assistance is switched on for the workspace. Everything it can draft can also be
     * entered by hand, so this only decides whether the draft buttons are offered.
     */
    assistance: z.boolean(),
  })
  .strict();

export const MeetingDecisionViewSchema = MeetingDecisionSchema.omit({
  recordedByStaffId: true,
  recordedByUserId: true,
})
  .extend({
    recordedBy: TeamMeetingPersonSchema.nullable(),
    /** Whether this reader may still change the text. Never true once the meeting is closed. */
    canEdit: z.boolean(),
  })
  .strict();

export const TeamMeetingDetailSchema = TeamMeetingSchema.omit({
  agenda: true,
  decisions: true,
  actions: true,
  minutes: true,
  participantStaffIds: true,
  organizerStaffId: true,
  createdByUserId: true,
})
  .extend({
    organizer: TeamMeetingPersonSchema,
    participants: z.array(TeamMeetingPersonSchema),
    agenda: z.array(AgendaItemViewSchema),
    status: TeamMeetingStatusSchema,
    closedAt: z.string().datetime().nullable(),
    decisions: z.array(MeetingDecisionViewSchema),
    /** How many follow-up tasks are linked; their state is read from Tasks separately. */
    actionCount: z.number().int().nonnegative(),
    /** How often minutes were sent; the texts are read separately. */
    minutesCount: z.number().int().nonnegative(),
    /** The reader's own staff profile, when they have one. */
    viewerStaffId: TeamMeetingStaffIdSchema.nullable(),
    access: TeamMeetingAccessSchema,
  })
  .strict();

export const TeamMeetingSummarySchema = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
    title: z.string(),
    startsAt: z.string().datetime(),
    durationMinutes: z.number().int().nullable(),
    organizer: TeamMeetingPersonSchema,
    participantCount: z.number().int().nonnegative(),
    agendaItemCount: z.number().int().nonnegative(),
    openAgendaItemCount: z.number().int().nonnegative(),
    previousMeetingId: z.string().uuid().nullable(),
    status: TeamMeetingStatusSchema,
    decisionCount: z.number().int().nonnegative(),
    actionCount: z.number().int().nonnegative(),
  })
  .strict();

export const TeamMeetingWhenSchema = z.enum(["upcoming", "past", "all"]);
export const ListTeamMeetingsQuerySchema = z
  .object({
    q: z.string().trim().max(TEAM_MEETINGS_LIMITS.searchMax).default(""),
    when: TeamMeetingWhenSchema.default("upcoming"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(TEAM_MEETINGS_LIMITS.pageSizeMax).default(25),
  })
  .strict();

export const TeamMeetingListSchema = z
  .object({
    items: z.array(TeamMeetingSummarySchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    access: z
      .object({
        canManage: z.boolean(),
        /** False when the signed-in account has no staff profile and may not manage. */
        canCreate: z.boolean(),
      })
      .strict(),
    viewerStaffId: TeamMeetingStaffIdSchema.nullable(),
  })
  .strict();

/** Active staff who can be chosen as organizer, participant or agenda item owner. */
export const TeamMeetingStaffOptionsSchema = z
  .object({
    items: z.array(z.object({ id: TeamMeetingStaffIdSchema, displayName: z.string() }).strict()),
  })
  .strict();

export type MeetingDecisionView = z.infer<typeof MeetingDecisionViewSchema>;
export type AgendaLink = z.infer<typeof AgendaLinkSchema>;
export type AgendaLinkView = z.infer<typeof AgendaLinkViewSchema>;
export type AgendaItem = z.infer<typeof AgendaItemSchema>;
export type AgendaItemView = z.infer<typeof AgendaItemViewSchema>;
export type TeamMeeting = z.infer<typeof TeamMeetingSchema>;
export type TeamMeetingAccess = z.infer<typeof TeamMeetingAccessSchema>;
export type TeamMeetingDetail = z.infer<typeof TeamMeetingDetailSchema>;
export type TeamMeetingSummary = z.infer<typeof TeamMeetingSummarySchema>;
export type TeamMeetingList = z.infer<typeof TeamMeetingListSchema>;
export type TeamMeetingStaffOptions = z.infer<typeof TeamMeetingStaffOptionsSchema>;
export type CreateTeamMeeting = z.infer<typeof CreateTeamMeetingSchema>;
export type UpdateTeamMeeting = z.infer<typeof UpdateTeamMeetingSchema>;
export type CopyTeamMeeting = z.infer<typeof CopyTeamMeetingSchema>;
export type AddAgendaItem = z.infer<typeof AddAgendaItemSchema>;
export type UpdateAgendaItem = z.infer<typeof UpdateAgendaItemSchema>;
export type ReorderAgenda = z.infer<typeof ReorderAgendaSchema>;
export type ListTeamMeetingsQuery = z.infer<typeof ListTeamMeetingsQuerySchema>;
