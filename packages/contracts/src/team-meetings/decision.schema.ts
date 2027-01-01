import { z } from "zod";
import {
  TEAM_MEETINGS_LIMITS,
  TeamMeetingExpectedVersionSchema,
  TeamMeetingInstantSchema,
  TeamMeetingPersonSchema,
  TeamMeetingStaffIdSchema,
} from "./common.schema";
import { TaskStatusSchema } from "../tasks/task.schema";

const decisionText = z.string().trim().min(1).max(TEAM_MEETINGS_LIMITS.decisionTextMax);

/**
 * What the meeting decided about one agenda item. Editable until the meeting is closed; after
 * that a correction is a new entry that names the decision it corrects, and both stay visible.
 */
export const MeetingDecisionSchema = z
  .object({
    id: z.string().uuid(),
    agendaItemId: z.string().uuid(),
    text: decisionText,
    /** Staff profile of the person who recorded it; null for a manager without one. */
    recordedByStaffId: TeamMeetingStaffIdSchema.nullable(),
    recordedByUserId: z.string().min(1),
    recordedAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    /** Set on a correction: the decision of this meeting it refers to. */
    correctsDecisionId: z.string().uuid().nullable(),
  })
  .strict();

/**
 * A follow-up that came out of the meeting. Tasks owns the task: its title, assignee, due date
 * and status are read from Tasks on every view and never copied here.
 */
export const MeetingActionSchema = z
  .object({
    id: z.string().uuid(),
    taskId: z.string().uuid(),
    agendaItemId: z.string().uuid().nullable(),
    decisionId: z.string().uuid().nullable(),
    createdByStaffId: TeamMeetingStaffIdSchema.nullable(),
    createdByUserId: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();

export const TeamMeetingStatusSchema = z.enum(["OPEN", "CLOSED"]);

/** Recording is append-only, so it carries no expected version. */
export const RecordDecisionSchema = z
  .object({ agendaItemId: z.string().uuid(), text: decisionText })
  .strict();
export const UpdateDecisionSchema = z
  .object({ text: decisionText, expectedVersion: TeamMeetingExpectedVersionSchema })
  .strict();
export const CorrectDecisionSchema = z.object({ text: decisionText }).strict();
export const CloseTeamMeetingSchema = z
  .object({ expectedVersion: TeamMeetingExpectedVersionSchema })
  .strict();
export const DeleteTeamMeetingSchema = CloseTeamMeetingSchema;

/** An action comes from an agenda item or from a decision of this meeting. */
const actionOrigin = {
  agendaItemId: z.string().uuid().nullable().default(null),
  decisionId: z.string().uuid().nullable().default(null),
};
const hasOrigin = (value: { agendaItemId?: string | null; decisionId?: string | null }) =>
  Boolean(value.agendaItemId) !== Boolean(value.decisionId);
const originIssue = {
  message: "Name either the agenda item or the decision the action comes from",
  path: ["agendaItemId"],
};

export const CreateMeetingActionSchema = z
  .object({
    title: z.string().trim().min(1).max(240),
    /** The assignee: an active staff member of the workspace. Checked by Tasks. */
    ownerStaffId: TeamMeetingStaffIdSchema,
    /** Optional, as in Tasks. */
    dueAt: TeamMeetingInstantSchema.nullable().default(null),
    ...actionOrigin,
  })
  .strict()
  .refine(hasOrigin, originIssue);
/** Attaches a task that already exists in Tasks and that the person may read. */
export const LinkMeetingActionSchema = z
  .object({ taskId: z.string().uuid(), ...actionOrigin })
  .strict()
  .refine(hasOrigin, originIssue);

/**
 * The task behind an action as Tasks reports it now. A reader without access to Tasks learns
 * only that a task exists.
 */
export const MeetingActionTaskSchema = z.discriminatedUnion("availability", [
  z
    .object({
      availability: z.literal("available"),
      taskId: z.string().uuid(),
      title: z.string(),
      status: TaskStatusSchema,
      owner: TeamMeetingPersonSchema,
      dueAt: z.string().datetime().nullable(),
    })
    .strict(),
  z.object({ availability: z.literal("unavailable") }).strict(),
]);
export const MeetingActionViewSchema = z
  .object({
    id: z.string().uuid(),
    agendaItemId: z.string().uuid().nullable(),
    decisionId: z.string().uuid().nullable(),
    createdBy: TeamMeetingPersonSchema.nullable(),
    createdAt: z.string().datetime(),
    task: MeetingActionTaskSchema,
  })
  .strict();
export const MeetingActionListSchema = z
  .object({
    items: z.array(MeetingActionViewSchema),
    access: z
      .object({
        /** Creating a task is decided by Tasks: it needs task management access. */
        canCreate: z.boolean(),
        /** Linking needs access to Tasks; the chosen task must be readable and changeable. */
        canLink: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type MeetingActionTask = z.infer<typeof MeetingActionTaskSchema>;
export type MeetingActionView = z.infer<typeof MeetingActionViewSchema>;
export type MeetingActionList = z.infer<typeof MeetingActionListSchema>;
export type MeetingDecision = z.infer<typeof MeetingDecisionSchema>;
export type MeetingAction = z.infer<typeof MeetingActionSchema>;
export type TeamMeetingStatus = z.infer<typeof TeamMeetingStatusSchema>;
export type RecordDecision = z.infer<typeof RecordDecisionSchema>;
export type UpdateDecision = z.infer<typeof UpdateDecisionSchema>;
export type CorrectDecision = z.infer<typeof CorrectDecisionSchema>;
export type CreateMeetingAction = z.infer<typeof CreateMeetingActionSchema>;
export type LinkMeetingAction = z.infer<typeof LinkMeetingActionSchema>;
