import { z } from "zod";
import {
  INITIATIVES_LIMITS,
  InitiativesExpectedVersionSchema,
  InitiativesLocalDateSchema,
} from "./common.schema";
import { MilestoneSchema } from "./milestone.schema";

/** States an initiative can be edited into. Completion has its own command. */
export const InitiativeOpenStatusSchema = z.enum(["PLANNED", "ACTIVE", "ON_HOLD"]);
export const InitiativeStatusSchema = z.enum([...InitiativeOpenStatusSchema.options, "COMPLETED"]);

const staffId = z.string().uuid();
const memberStaffIds = z
  .array(staffId)
  .max(INITIATIVES_LIMITS.membersPerInitiative)
  .refine((ids) => new Set(ids).size === ids.length, "List each member once");

const initiativeFields = {
  name: z.string().trim().min(1).max(INITIATIVES_LIMITS.nameMax),
  description: z.string().trim().min(1).max(INITIATIVES_LIMITS.descriptionMax).nullable(),
  /** The accountable People staff profile; always has access like a member. */
  ownerStaffId: staffId,
  /** Further People staff profiles who may read the initiative. */
  memberStaffIds,
  startDate: InitiativesLocalDateSchema.nullable(),
  targetDate: InitiativesLocalDateSchema.nullable(),
};

const dateOrder = (value: { startDate?: string | null; targetDate?: string | null }) =>
  !value.startDate || !value.targetDate || value.startDate <= value.targetDate;
const dateOrderIssue = {
  message: "The start date must be on or before the target date",
  path: ["targetDate"],
};

/** The stored record. It references staff by id and copies no names. */
export const InitiativeSchema = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
    ...initiativeFields,
    status: InitiativeStatusSchema,
    /** Ordered. Absent on records saved before milestones existed. */
    milestones: z
      .array(MilestoneSchema)
      .max(INITIATIVES_LIMITS.milestonesPerInitiative)
      .default([]),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    archivedAt: z.string().datetime().nullable(),
  })
  .strict();

/** A staff profile as shown next to an initiative. */
export const InitiativePersonSchema = z
  .object({
    staffId,
    /** `null` when the profile no longer exists. */
    displayName: z.string().nullable(),
    archived: z.boolean(),
  })
  .strict();
export const InitiativeAccessSchema = z.object({ canManage: z.boolean() }).strict();

export const InitiativeViewSchema = InitiativeSchema.extend({
  owner: InitiativePersonSchema,
  members: z.array(InitiativePersonSchema),
  access: InitiativeAccessSchema,
});

export const CreateInitiativeSchema = z
  .object({
    ...initiativeFields,
    description: initiativeFields.description.default(null),
    memberStaffIds: memberStaffIds.default([]),
    startDate: initiativeFields.startDate.default(null),
    targetDate: initiativeFields.targetDate.default(null),
    status: InitiativeOpenStatusSchema.default("PLANNED"),
  })
  .strict()
  .refine(dateOrder, dateOrderIssue);

/** Full replacement of the editable fields at the expected version. */
export const UpdateInitiativeSchema = z
  .object({
    version: InitiativesExpectedVersionSchema,
    ...initiativeFields,
    status: InitiativeOpenStatusSchema,
  })
  .strict()
  .refine(dateOrder, dateOrderIssue);

/** Complete, reopen, archive and restore. */
export const InitiativeVersionCommandSchema = z
  .object({ version: InitiativesExpectedVersionSchema })
  .strict();

export const ListInitiativesQuerySchema = z
  .object({
    /** Matches the name or description. */
    q: z.string().trim().max(INITIATIVES_LIMITS.nameMax).optional(),
    status: InitiativeStatusSchema.optional(),
    archived: z.enum(["active", "archived", "all"]).default("active"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(INITIATIVES_LIMITS.pageSizeMax).default(25),
  })
  .strict();

export const InitiativeListItemSchema = InitiativeSchema.pick({
  id: true,
  version: true,
  name: true,
  status: true,
  startDate: true,
  targetDate: true,
  updatedAt: true,
  archivedAt: true,
})
  .extend({ owner: InitiativePersonSchema, memberCount: z.number().int().nonnegative() })
  .strict();
/** Counts only the initiatives the reader may open. */
export const InitiativeListSchema = z
  .object({
    items: z.array(InitiativeListItemSchema),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    access: InitiativeAccessSchema,
  })
  .strict();

/** Active staff a manager can choose as owner or member. */
export const InitiativeStaffOptionsSchema = z
  .object({ items: z.array(z.object({ staffId, displayName: z.string() }).strict()) })
  .strict();

export const InitiativeTrackedFieldSchema = z.enum([
  "name",
  "description",
  "ownerStaffId",
  "startDate",
  "targetDate",
  "status",
]);
export const InitiativeHistoryKindSchema = z.enum([
  "CREATED",
  "UPDATED",
  "COMPLETED",
  "REOPENED",
  "ARCHIVED",
  "RESTORED",
  "MILESTONE_ADDED",
  "MILESTONE_CHANGED",
  "MILESTONE_REACHED",
  "MILESTONE_REOPENED",
  "MILESTONE_REMOVED",
  "MILESTONES_REORDERED",
]);
export const InitiativeHistoryEntrySchema = z
  .object({
    initiativeId: z.string().uuid(),
    /** The record version this entry produced. */
    version: z.number().int().positive(),
    kind: InitiativeHistoryKindSchema,
    at: z.string().datetime(),
    actorUserId: z.string().min(1),
    changes: z.array(
      z
        .object({
          field: InitiativeTrackedFieldSchema,
          from: z.string().nullable(),
          to: z.string().nullable(),
        })
        .strict()
    ),
    membersAdded: z.array(staffId),
    membersRemoved: z.array(staffId),
    /** The milestone as it was saved, or as it was before its removal. */
    milestone: MilestoneSchema.nullable().default(null),
  })
  .strict();
/** Newest first, with the staff profiles the entries mention. */
export const InitiativeHistorySchema = z
  .object({
    items: z.array(InitiativeHistoryEntrySchema),
    people: z.array(InitiativePersonSchema),
  })
  .strict();

export type InitiativeStatus = z.infer<typeof InitiativeStatusSchema>;
export type InitiativeOpenStatus = z.infer<typeof InitiativeOpenStatusSchema>;
export type Initiative = z.infer<typeof InitiativeSchema>;
export type InitiativePerson = z.infer<typeof InitiativePersonSchema>;
export type InitiativeAccess = z.infer<typeof InitiativeAccessSchema>;
export type InitiativeView = z.infer<typeof InitiativeViewSchema>;
export type CreateInitiative = z.infer<typeof CreateInitiativeSchema>;
export type UpdateInitiative = z.infer<typeof UpdateInitiativeSchema>;
export type ListInitiativesQuery = z.infer<typeof ListInitiativesQuerySchema>;
export type InitiativeListItem = z.infer<typeof InitiativeListItemSchema>;
export type InitiativeList = z.infer<typeof InitiativeListSchema>;
export type InitiativeStaffOptions = z.infer<typeof InitiativeStaffOptionsSchema>;
export type InitiativeTrackedField = z.infer<typeof InitiativeTrackedFieldSchema>;
export type InitiativeHistoryEntry = z.infer<typeof InitiativeHistoryEntrySchema>;
export type InitiativeHistory = z.infer<typeof InitiativeHistorySchema>;
