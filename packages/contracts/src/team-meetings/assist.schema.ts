import { z } from "zod";
import { TEAM_MEETINGS_LIMITS } from "./common.schema";

/**
 * Drafts from assistance. A draft is never stored: it is a suggestion the person reads, and it
 * becomes an agenda item, a decision or a task only when they confirm it through the same
 * request a manual entry uses. Every drafted entry names the record it came from.
 */
const unconfirmed = z.literal(true);
const excerpt = z.string().min(1).max(TEAM_MEETINGS_LIMITS.draftExcerptMax);

export const DraftedAgendaItemSchema = z
  .object({
    title: z.string().min(1).max(TEAM_MEETINGS_LIMITS.itemTitleMax),
    notes: z.string().max(TEAM_MEETINGS_LIMITS.draftNotesMax).nullable(),
    /** The unfinished agenda item or open follow-up task of the previous meeting. */
    source: z
      .object({
        kind: z.enum(["agenda-item", "action"]),
        /** The agenda item id, or the action id, in the previous meeting. */
        id: z.string().uuid(),
        text: excerpt,
      })
      .strict(),
    unconfirmed,
  })
  .strict();

/** The agenda note a drafted decision or action was taken from, quoted word for word. */
export const DraftSourceNoteSchema = z
  .object({
    agendaItemId: z.string().uuid(),
    agendaItemTitle: z.string(),
    excerpt,
  })
  .strict();

export const DraftedDecisionSchema = z
  .object({
    agendaItemId: z.string().uuid(),
    text: z.string().min(1).max(TEAM_MEETINGS_LIMITS.decisionTextMax),
    source: DraftSourceNoteSchema,
    unconfirmed,
  })
  .strict();

/** A drafted task has no assignee and no due date: the person who confirms it chooses them. */
export const DraftedActionSchema = z
  .object({
    agendaItemId: z.string().uuid(),
    title: z.string().min(1).max(240),
    source: DraftSourceNoteSchema,
    unconfirmed,
  })
  .strict();

const notDrafted = [
  /** There is nothing to draft from. */
  z.object({ status: z.literal("insufficient") }).strict(),
  /** Assistance is off, not configured, over its limit, or gave no usable reply. */
  z.object({ status: z.literal("unavailable") }).strict(),
] as const;

export const MeetingAgendaDraftSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("drafted"),
      /** The meeting the unfinished items and open tasks were read from. */
      sourceMeetingId: z.string().uuid(),
      items: z.array(DraftedAgendaItemSchema).max(TEAM_MEETINGS_LIMITS.draftItemsMax),
      generatedAt: z.string().datetime(),
    })
    .strict(),
  ...notDrafted,
]);

export const MeetingMinutesDraftSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("drafted"),
      /** The version of the meeting whose notes were read. */
      meetingVersion: z.number().int().positive(),
      decisions: z.array(DraftedDecisionSchema).max(TEAM_MEETINGS_LIMITS.draftItemsMax),
      actions: z.array(DraftedActionSchema).max(TEAM_MEETINGS_LIMITS.draftItemsMax),
      generatedAt: z.string().datetime(),
    })
    .strict(),
  ...notDrafted,
]);

export type DraftedAgendaItem = z.infer<typeof DraftedAgendaItemSchema>;
export type DraftSourceNote = z.infer<typeof DraftSourceNoteSchema>;
export type DraftedDecision = z.infer<typeof DraftedDecisionSchema>;
export type DraftedAction = z.infer<typeof DraftedActionSchema>;
export type MeetingAgendaDraft = z.infer<typeof MeetingAgendaDraftSchema>;
export type MeetingMinutesDraft = z.infer<typeof MeetingMinutesDraftSchema>;
