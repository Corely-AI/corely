import { z } from "zod";
import { InitiativeTaskSchema, MilestoneSchema, TaskCountsSchema } from "./milestone.schema";

export const MAX_PROGRESS_DRAFT_ENTRIES = 8;

/** A current fact with the record it comes from, which is its citation. Names no person. */
export const InitiativeProgressEntrySchema = z.discriminatedUnion("kind", [
  MilestoneSchema.extend({
    kind: z.literal("milestone"),
    /** Open although its target date has passed. */
    late: z.boolean(),
    /** `null` when the reader cannot use Tasks. */
    tasks: TaskCountsSchema.nullable(),
  }).strict(),
  InitiativeTaskSchema.omit({ ownerName: true, ownerArchived: true })
    .extend({ kind: z.literal("task") })
    .strict(),
]);

/**
 * A progress summary for the reader to check, copy and share. It is never stored. The model only
 * chooses which facts to mention; every value is read from Initiatives and Tasks.
 */
export const InitiativeProgressSummarySchema = z
  .object({
    status: z.literal("drafted"),
    checkedAt: z.string().datetime(),
    timezone: z.string().min(1),
    milestones: z.number().int().positive(),
    reached: z.number().int().nonnegative(),
    /** Totals over all milestones; `null` when the reader cannot use Tasks. */
    tasks: TaskCountsSchema.nullable(),
    /** Linked tasks left out because the reader may not see them. */
    hidden: z.number().int().nonnegative(),
    entries: z.array(InitiativeProgressEntrySchema).min(1).max(MAX_PROGRESS_DRAFT_ENTRIES),
  })
  .strict();
export const InitiativeProgressDraftSchema = z.discriminatedUnion("status", [
  InitiativeProgressSummarySchema,
  /** There is nothing to summarize, or the model chose nothing valid. */
  z.object({ status: z.literal("insufficient") }).strict(),
  /** A chosen fact changed while the draft was prepared. */
  z.object({ status: z.literal("changed") }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
]);
export type InitiativeProgressEntry = z.infer<typeof InitiativeProgressEntrySchema>;
export type InitiativeProgressSummary = z.infer<typeof InitiativeProgressSummarySchema>;
export type InitiativeProgressDraft = z.infer<typeof InitiativeProgressDraftSchema>;
