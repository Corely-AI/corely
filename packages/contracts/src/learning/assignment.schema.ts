import { z } from "zod";
import { corelyLocales } from "../localization";
import { LEARNING_LIMITS, LearningExpectedVersionSchema } from "./common.schema";
import {
  TrainingPathStatusSchema,
  TrainingPathStepViewSchema,
  TrainingStaffIdSchema,
  TrainingStaffSchema,
} from "./path.schema";

/** Outbox event that wakes the follow-up of an assignment on its due date. */
export const TrainingAssignmentDueEvent = "learning.assignment.due";
export const TrainingAssignmentDueEventSchema = z
  .object({
    workspaceId: z.string().min(1),
    assignmentId: z.string().uuid(),
    /** The due date the follow-up was scheduled for. A changed date makes the event stale. */
    dueDate: z.string().date(),
  })
  .strict();

/**
 * One follow-up task per assignment. `blocked` means the person who assigned the training could
 * not create a task when it fell due, for example because Tasks is not enabled.
 */
export const TrainingFollowUpStatusSchema = z.enum(["none", "scheduled", "created", "blocked"]);

/**
 * A statement that a step was done. It holds who said so and when, and the published version
 * of the procedure at that moment. It holds no score, grade or result.
 */
export const TrainingStepCompletionSchema = z
  .object({
    stepId: z.string().uuid(),
    attestedByUserId: z.string().min(1),
    attestedAt: z.string().datetime(),
    /** Published Knowledge version the step pointed at. Null for a link. */
    procedureVersion: z.number().int().positive().nullable(),
  })
  .strict();

/** A completion that a re-attestation request replaced. Kept as history and never counted. */
export const TrainingEarlierCompletionSchema = TrainingStepCompletionSchema.extend({
  replacedAt: z.string().datetime(),
  replacedByUserId: z.string().min(1),
}).strict();

export const TrainingAssignmentSchema = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
    pathId: z.string().uuid(),
    staffId: TrainingStaffIdSchema,
    dueDate: z.string().date().nullable(),
    /** Copied from the path when the assignment was made. */
    reviewerStaffId: TrainingStaffIdSchema.nullable(),
    assignedByUserId: z.string().min(1),
    assignedAt: z.string().datetime(),
    /** Kept when a step later leaves the path; only steps still in the path count. */
    completions: z.array(TrainingStepCompletionSchema).max(400),
    /** Completions made on an older procedure version that a training owner asked to repeat. */
    earlierCompletions: z.array(TrainingEarlierCompletionSchema).max(400).default([]),
    /**
     * The latest request to attest a changed step again. `completedBefore` is when the record
     * was completed before that request reopened it.
     */
    reattestation: z
      .object({
        requestedAt: z.string().datetime(),
        requestedByUserId: z.string().min(1),
        completedBefore: z.string().datetime().nullable(),
      })
      .strict()
      .nullable()
      .default(null),
    confirmation: z
      .object({ confirmedByUserId: z.string().min(1), confirmedAt: z.string().datetime() })
      .strict()
      .nullable(),
    /** Set once, when the last step is done and any required confirmation is given. */
    completedAt: z.string().datetime().nullable(),
    withdrawnAt: z.string().datetime().nullable(),
    followUp: z
      .object({
        status: TrainingFollowUpStatusSchema,
        /** The task in Tasks, which owns it. */
        taskId: z.string().nullable(),
      })
      .strict(),
    /** Language of the follow-up task title. */
    language: z.enum(corelyLocales),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

/**
 * Derived on every read. `awaitingConfirmation` means every step is done and the named reviewer
 * has not confirmed yet.
 */
export const TrainingAssignmentStatusSchema = z.enum([
  "notStarted",
  "inProgress",
  "awaitingConfirmation",
  "completed",
  "withdrawn",
]);

const person = z.object({ userId: z.string(), name: z.string().nullable() }).strict();

/** A path step with the reader's view of its target and the completion recorded for it. */
export const TrainingAssignmentStepSchema = z
  .object({
    step: TrainingPathStepViewSchema,
    done: z
      .object({
        attestedAt: z.string().datetime(),
        attestedBy: person,
        procedureVersion: z.number().int().positive().nullable(),
        /**
         * The procedure was published again since. False when the reader cannot see the
         * procedure's current version.
         */
        olderVersion: z.boolean(),
      })
      .strict()
      .nullable(),
    /** Earlier completions of this step that a re-attestation request replaced, oldest first. */
    earlier: z.array(
      z
        .object({
          attestedAt: z.string().datetime(),
          attestedBy: person,
          procedureVersion: z.number().int().positive().nullable(),
          replacedAt: z.string().datetime(),
        })
        .strict()
    ),
  })
  .strict();

export const TrainingAssignmentAccessSchema = z
  .object({
    /** The reader may mark outstanding steps as done. */
    canAttest: z.boolean(),
    /**
     * Confirmation is pending, and the reader is the named reviewer or may manage records. Never
     * true for the reader's own training.
     */
    canConfirm: z.boolean(),
    canWithdraw: z.boolean(),
  })
  .strict();

const assignmentSummary = {
  id: z.string().uuid(),
  version: z.number().int().positive(),
  path: z
    .object({ id: z.string().uuid(), name: z.string(), status: TrainingPathStatusSchema })
    .strict(),
  staff: TrainingStaffSchema,
  /** True when the record belongs to the reader's own staff profile. */
  mine: z.boolean(),
  status: TrainingAssignmentStatusSchema,
  dueDate: z.string().date().nullable(),
  /** Past its due date and neither completed nor withdrawn. */
  overdue: z.boolean(),
  /** Steps of the current path that are done, and how many the path has. */
  progress: z
    .object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
    .strict(),
  reviewer: TrainingStaffSchema.nullable(),
  assignedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  /** A training owner asked for a changed step to be attested again, and it is still open. */
  reattestationOpen: z.boolean(),
};

export const TrainingAssignmentListItemSchema = z.object(assignmentSummary).strict();

export const TrainingAssignmentViewSchema = z
  .object({
    ...assignmentSummary,
    assignedBy: person,
    confirmation: z
      .object({ confirmedAt: z.string().datetime(), confirmedBy: person })
      .strict()
      .nullable(),
    withdrawnAt: z.string().datetime().nullable(),
    reattestation: z
      .object({
        requestedAt: z.string().datetime(),
        requestedBy: person,
        completedBefore: z.string().datetime().nullable(),
      })
      .strict()
      .nullable(),
    steps: z.array(TrainingAssignmentStepSchema),
    followUp: z
      .object({
        status: TrainingFollowUpStatusSchema,
        /** Present only when the reader may open the task. */
        taskId: z.string().nullable(),
      })
      .strict(),
    access: TrainingAssignmentAccessSchema,
  })
  .strict();

export const AssignTrainingSchema = z
  .object({
    pathId: z.string().uuid(),
    staffIds: z
      .array(TrainingStaffIdSchema)
      .min(1)
      .max(LEARNING_LIMITS.assignStaffMax)
      .refine((ids) => new Set(ids).size === ids.length, "A staff member is listed twice"),
    dueDate: z.string().date().nullable().default(null),
    language: z.enum(corelyLocales).default("en"),
  })
  .strict();

/**
 * Every chosen staff member's assignment. Someone who already had one keeps it unchanged and is
 * counted in `existing`.
 */
export const AssignTrainingResultSchema = z
  .object({
    items: z.array(TrainingAssignmentListItemSchema),
    created: z.number().int().nonnegative(),
    existing: z.number().int().nonnegative(),
  })
  .strict();

export const TrainingAssignmentVersionCommandSchema = z
  .object({ version: LearningExpectedVersionSchema })
  .strict();

/**
 * Attests a step at the record version the person loaded. `procedureVersion` is the published
 * version they were shown, null for a link. A procedure published again since is refused, so a
 * record never names a version the person did not see.
 */
export const AttestTrainingStepSchema = z
  .object({
    version: LearningExpectedVersionSchema,
    procedureVersion: z.number().int().positive().nullable(),
  })
  .strict();

/**
 * `open` is everything not completed and not withdrawn. `open`, `overdue` and
 * `awaitingConfirmation` leave out staff who have left; their records stay under the others.
 */
export const TrainingAssignmentFilterSchema = z.enum([
  "open",
  "overdue",
  "awaitingConfirmation",
  "completed",
  "withdrawn",
  "all",
]);
export const ListTrainingAssignmentsQuerySchema = z
  .object({
    pathId: z.string().uuid().optional(),
    staffId: TrainingStaffIdSchema.optional(),
    status: TrainingAssignmentFilterSchema.default("open"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(LEARNING_LIMITS.pageSizeMax).default(25),
  })
  .strict();

export const TrainingRecordsAccessSchema = z
  .object({
    /** The reader may assign training and sees every record of the workspace. */
    canManage: z.boolean(),
  })
  .strict();
export const TrainingAssignmentListSchema = z
  .object({
    items: z.array(TrainingAssignmentListItemSchema),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    /** The day overdue was judged against (UTC). */
    asOf: z.string().date(),
    access: TrainingRecordsAccessSchema,
  })
  .strict();

/** The reader's own training, and records waiting for the reader's confirmation. */
export const MyTrainingSchema = z
  .object({
    /** False when the reader's account is not linked to a staff profile. */
    staffLinked: z.boolean(),
    items: z.array(TrainingAssignmentListItemSchema),
    toConfirm: z.array(TrainingAssignmentListItemSchema),
    asOf: z.string().date(),
  })
  .strict();

/** What a training owner needs to assign: published paths and current staff, by name. */
export const TrainingAssignOptionsSchema = z
  .object({
    paths: z.array(
      z
        .object({
          id: z.string().uuid(),
          name: z.string(),
          stepCount: z.number().int().nonnegative(),
          reviewer: TrainingStaffSchema.nullable(),
        })
        .strict()
    ),
    staff: z.array(TrainingStaffSchema),
  })
  .strict();

/** Current staff by name, for choosing a reviewer. */
export const TrainingStaffOptionsSchema = z
  .object({ items: z.array(TrainingStaffSchema) })
  .strict();

export type TrainingFollowUpStatus = z.infer<typeof TrainingFollowUpStatusSchema>;
export type TrainingStepCompletion = z.infer<typeof TrainingStepCompletionSchema>;
export type TrainingEarlierCompletion = z.infer<typeof TrainingEarlierCompletionSchema>;
export type TrainingAssignment = z.infer<typeof TrainingAssignmentSchema>;
export type TrainingAssignmentStatus = z.infer<typeof TrainingAssignmentStatusSchema>;
export type TrainingAssignmentStep = z.infer<typeof TrainingAssignmentStepSchema>;
export type TrainingAssignmentAccess = z.infer<typeof TrainingAssignmentAccessSchema>;
export type TrainingAssignmentListItem = z.infer<typeof TrainingAssignmentListItemSchema>;
export type TrainingAssignmentView = z.infer<typeof TrainingAssignmentViewSchema>;
export type AssignTraining = z.infer<typeof AssignTrainingSchema>;
export type AttestTrainingStep = z.infer<typeof AttestTrainingStepSchema>;
export type AssignTrainingResult = z.infer<typeof AssignTrainingResultSchema>;
export type TrainingAssignmentFilter = z.infer<typeof TrainingAssignmentFilterSchema>;
export type ListTrainingAssignmentsQuery = z.infer<typeof ListTrainingAssignmentsQuerySchema>;
export type TrainingAssignmentList = z.infer<typeof TrainingAssignmentListSchema>;
export type MyTraining = z.infer<typeof MyTrainingSchema>;
export type TrainingAssignOptions = z.infer<typeof TrainingAssignOptionsSchema>;
export type TrainingStaffOptions = z.infer<typeof TrainingStaffOptionsSchema>;
