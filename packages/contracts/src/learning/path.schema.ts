import { z } from "zod";
import { LEARNING_LIMITS, LearningExpectedVersionSchema } from "./common.schema";

/**
 * A draft is being assembled, a published path is approved by a training owner, and an archived
 * path is kept for its records but can no longer be changed.
 */
export const TrainingPathStatusSchema = z.enum(["draft", "published", "archived"]);

const stepId = z.string().uuid();
/** A People staff profile id. Learning stores the id and reads the name from People. */
export const TrainingStaffIdSchema = z.string().trim().min(1).max(160);
/** Web address of approved external material. Credentials in the address are refused. */
export const TrainingLinkUrlSchema = z
  .string()
  .max(LEARNING_LIMITS.urlMax)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Use an http or https address without sign-in details");

const procedureStepFields = {
  kind: z.literal("procedure"),
  /** Knowledge procedure id. Learning keeps no copy of its title or content. */
  procedureId: z.string().uuid(),
};
const linkStepFields = {
  kind: z.literal("link"),
  title: z.string().trim().min(1).max(LEARNING_LIMITS.stepTitleMax),
  url: TrainingLinkUrlSchema,
};

/** Stored step. Its id stays the same for as long as the step is part of the path. */
export const TrainingPathStepSchema = z.discriminatedUnion("kind", [
  z.object({ id: stepId, ...procedureStepFields }).strict(),
  z.object({ id: stepId, ...linkStepFields }).strict(),
]);
/** A step without an id is new; one with an id refers to a step already in the path. */
export const TrainingPathStepInputSchema = z.discriminatedUnion("kind", [
  z.object({ id: stepId.optional(), ...procedureStepFields }).strict(),
  z.object({ id: stepId.optional(), ...linkStepFields }).strict(),
]);

const pathFields = {
  name: z.string().trim().min(1).max(LEARNING_LIMITS.nameMax),
  description: z.string().trim().min(1).max(LEARNING_LIMITS.descriptionMax).nullable(),
};

export const TrainingPathSchema = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
    ...pathFields,
    /** The accountable training owner (an account id, not a staff profile). */
    ownerUserId: z.string().min(1),
    /**
     * Staff profile of the person who confirms completion, or null when no confirmation is
     * needed. Copied to an assignment when it is made, so a later change affects new ones only.
     */
    reviewerStaffId: TrainingStaffIdSchema.nullable().default(null),
    status: TrainingPathStatusSchema,
    /** In the order staff are expected to follow. */
    steps: z.array(TrainingPathStepSchema).max(LEARNING_LIMITS.stepsPerPath),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    publishedAt: z.string().datetime().nullable(),
    archivedAt: z.string().datetime().nullable(),
  })
  .strict();

/**
 * A step as one reader sees it. A procedure the reader may not open, or that is no longer
 * published, is `available: false` and carries neither title nor version.
 */
export const TrainingPathStepViewSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id: stepId,
      ...procedureStepFields,
      available: z.boolean(),
      title: z.string().nullable(),
      /** Published Knowledge version at the time of reading. */
      procedureVersion: z.number().int().positive().nullable(),
    })
    .strict(),
  z.object({ id: stepId, ...linkStepFields }).strict(),
]);

export const TrainingPathAccessSchema = z
  .object({ canManage: z.boolean(), canAssign: z.boolean() })
  .strict();

/** A staff member by name only. `archived` marks someone who has left. */
export const TrainingStaffSchema = z
  .object({ staffId: TrainingStaffIdSchema, displayName: z.string(), archived: z.boolean() })
  .strict();

export const TrainingPathViewSchema = TrainingPathSchema.omit({ steps: true })
  .extend({
    ownerName: z.string().nullable(),
    /** Null when the path needs no confirmation, or the reviewer's profile no longer exists. */
    reviewer: TrainingStaffSchema.nullable(),
    steps: z.array(TrainingPathStepViewSchema),
    access: TrainingPathAccessSchema,
  })
  .strict();

export const CreateTrainingPathSchema = z
  .object({
    name: pathFields.name,
    description: pathFields.description.default(null),
    steps: z.array(TrainingPathStepInputSchema).max(LEARNING_LIMITS.stepsPerPath).default([]),
  })
  .strict();

/** Full replacement of the editable fields at the expected version. */
export const UpdateTrainingPathSchema = z
  .object({
    version: LearningExpectedVersionSchema,
    ...pathFields,
    /** Stays with the current owner, or moves to the person making the change. */
    ownerUserId: z.string().min(1),
    steps: z.array(TrainingPathStepInputSchema).max(LEARNING_LIMITS.stepsPerPath),
  })
  .strict();

export const TrainingPathVersionCommandSchema = z
  .object({ version: LearningExpectedVersionSchema })
  .strict();

/** Names the reviewer who confirms completion, or removes the requirement with null. */
export const SetTrainingPathReviewerSchema = z
  .object({
    version: LearningExpectedVersionSchema,
    reviewerStaffId: TrainingStaffIdSchema.nullable(),
  })
  .strict();

/** `current` is every path that is not archived. */
export const TrainingPathStatusFilterSchema = z.enum([
  "current",
  "draft",
  "published",
  "archived",
  "all",
]);
export const ListTrainingPathsQuerySchema = z
  .object({
    /** Matches the name or the description. */
    q: z.string().trim().max(LEARNING_LIMITS.searchMax).optional(),
    status: TrainingPathStatusFilterSchema.default("current"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(LEARNING_LIMITS.pageSizeMax).default(25),
  })
  .strict();

export const TrainingPathListItemSchema = TrainingPathSchema.omit({ steps: true })
  .extend({ ownerName: z.string().nullable(), stepCount: z.number().int().nonnegative() })
  .strict();
export const TrainingPathListSchema = z
  .object({
    items: z.array(TrainingPathListItemSchema),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    access: TrainingPathAccessSchema,
  })
  .strict();

/** Published procedures a training owner may add to a path. */
export const TrainingProcedureOptionsQuerySchema = z
  .object({ query: z.string().trim().max(LEARNING_LIMITS.searchMax).default("") })
  .strict();
export const TrainingProcedureOptionsSchema = z
  .object({
    /** False when the reader has no Knowledge access; `items` is then empty. */
    knowledgeAvailable: z.boolean(),
    items: z.array(
      z
        .object({
          procedureId: z.string().uuid(),
          title: z.string(),
          procedureVersion: z.number().int().positive(),
        })
        .strict()
    ),
    /** More procedures matched than are listed. */
    limited: z.boolean(),
  })
  .strict();

export type TrainingPathStatus = z.infer<typeof TrainingPathStatusSchema>;
export type TrainingPathStep = z.infer<typeof TrainingPathStepSchema>;
export type TrainingPathStepInput = z.infer<typeof TrainingPathStepInputSchema>;
export type TrainingPathStepView = z.infer<typeof TrainingPathStepViewSchema>;
export type TrainingPath = z.infer<typeof TrainingPathSchema>;
export type TrainingStaff = z.infer<typeof TrainingStaffSchema>;
export type TrainingPathAccess = z.infer<typeof TrainingPathAccessSchema>;
export type TrainingPathView = z.infer<typeof TrainingPathViewSchema>;
export type CreateTrainingPath = z.infer<typeof CreateTrainingPathSchema>;
export type UpdateTrainingPath = z.infer<typeof UpdateTrainingPathSchema>;
export type TrainingPathStatusFilter = z.infer<typeof TrainingPathStatusFilterSchema>;
export type ListTrainingPathsQuery = z.infer<typeof ListTrainingPathsQuerySchema>;
export type TrainingPathListItem = z.infer<typeof TrainingPathListItemSchema>;
export type TrainingPathList = z.infer<typeof TrainingPathListSchema>;
export type TrainingProcedureOptions = z.infer<typeof TrainingProcedureOptionsSchema>;
