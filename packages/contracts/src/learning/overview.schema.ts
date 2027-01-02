import { z } from "zod";
import { LEARNING_LIMITS } from "./common.schema";
import { TrainingAssignmentListItemSchema } from "./assignment.schema";

const count = z.number().int().nonnegative();

/**
 * Where the current staff a reader may see stand on one path. The three groups do not overlap:
 * `overdue` is open training past its due date and `inProgress` is every other open record,
 * started or not. Withdrawn training and staff who have left are not counted.
 */
export const TrainingOverviewCountsSchema = z
  .object({ assigned: count, completed: count, inProgress: count, overdue: count })
  .strict();

export const TrainingOverviewAccessSchema = z
  .object({
    /** The reader sees every record and may ask for re-attestation. Otherwise: direct reports. */
    canManage: z.boolean(),
  })
  .strict();

/** Published paths with the counts of the records the reader may see. */
export const TrainingOverviewSchema = z
  .object({
    items: z.array(
      z
        .object({
          path: z
            .object({ id: z.string().uuid(), name: z.string(), stepCount: count })
            .strict(),
          counts: TrainingOverviewCountsSchema,
        })
        .strict()
    ),
    /** The day overdue was judged against (UTC). */
    asOf: z.string().date(),
    access: TrainingOverviewAccessSchema,
  })
  .strict();

export const TrainingOverviewPersonSchema = z
  .object({
    assignment: TrainingAssignmentListItemSchema,
    /**
     * Steps this person marked as done on a procedure version older than the published one, as
     * far as the reader can see the procedures.
     */
    olderVersionSteps: count,
  })
  .strict();

/**
 * A procedure step that was published again after people marked it as done. Only procedures the
 * reader can open are listed.
 */
export const TrainingChangedStepSchema = z
  .object({
    stepId: z.string().uuid(),
    title: z.string(),
    publishedVersion: z.number().int().positive(),
    /** Current staff whose completion of this step was made on an older version. */
    olderCompletions: count,
  })
  .strict();

export const TrainingPathOverviewSchema = z
  .object({
    path: z.object({ id: z.string().uuid(), name: z.string(), stepCount: count }).strict(),
    counts: TrainingOverviewCountsSchema,
    overdue: z.array(TrainingOverviewPersonSchema),
    inProgress: z.array(TrainingOverviewPersonSchema),
    completed: z.array(TrainingOverviewPersonSchema),
    changedSteps: z.array(TrainingChangedStepSchema),
    /** Records of staff who have left. They are kept and listed under the training records. */
    formerStaffRecords: count,
    asOf: z.string().date(),
    access: TrainingOverviewAccessSchema,
  })
  .strict();

export const ExportTrainingOverviewQuerySchema = z
  .object({ pathId: z.string().uuid().optional() })
  .strict();

/**
 * A training owner's decision to have a changed procedure step attested again by everyone whose
 * completion was made on an older version.
 */
export const RequestReattestationSchema = z
  .object({
    /** The published version the training owner saw. A newer one refuses the request. */
    procedureVersion: z.number().int().positive(),
    /** New due date for the reopened records. Without one, a reopened record has none. */
    dueDate: z.string().date().nullable().default(null),
  })
  .strict();

export const ReattestationResultSchema = z
  .object({
    /** Records reopened by this request. */
    requested: count,
    /** Records still on an older version, when one request could not take them all. */
    remaining: count,
  })
  .strict();

/**
 * Assistant tools. Both read with the member's own access and change nothing: a training owner
 * edits the path and sends any message themselves.
 */
export const LearningTools = {
  suggestProcedures: "learning_suggestProcedures",
  prepareReminder: "learning_prepareReminder",
} as const;
export const SuggestProceduresToolInputSchema = z
  .object({
    query: z.string().trim().min(1).max(LEARNING_LIMITS.searchMax),
    /** Leaves out procedures that are already steps of this path. */
    pathId: z.string().uuid().optional(),
  })
  .strict();
export const PrepareReminderToolInputSchema = z.object({ pathId: z.string().uuid() }).strict();

export type TrainingOverviewCounts = z.infer<typeof TrainingOverviewCountsSchema>;
export type TrainingOverview = z.infer<typeof TrainingOverviewSchema>;
export type TrainingOverviewPerson = z.infer<typeof TrainingOverviewPersonSchema>;
export type TrainingChangedStep = z.infer<typeof TrainingChangedStepSchema>;
export type TrainingPathOverview = z.infer<typeof TrainingPathOverviewSchema>;
export type RequestReattestation = z.infer<typeof RequestReattestationSchema>;
export type ReattestationResult = z.infer<typeof ReattestationResultSchema>;
