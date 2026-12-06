import { z } from "zod";
import {
  SHIFTS_LIMITS,
  ShiftsExpectedVersionSchema,
  ShiftsLocalDateSchema,
  ShiftsLocalTimeSchema,
  ShiftsStaffIdSchema,
  ShiftsTimezoneSchema,
} from "./common.schema";
import {
  CoverageRequirementSchema,
  SHIFTS_COVERAGE_LIMITS,
  ShiftEligibilitySchema,
} from "./coverage.schema";

const label = z.string().trim().min(1).max(SHIFTS_LIMITS.shiftLabelMax);
const note = z.string().trim().max(SHIFTS_LIMITS.shiftNoteMax);
const name = z.string().trim().min(1).max(SHIFTS_LIMITS.nameMax);

/**
 * Manager-entered civil interval. `endTime <= startTime` means the shift ends on the next civil
 * day; equal times are rejected. Instants are always derived by the server.
 */
export const PlannedShiftInputSchema = z
  .object({
    date: ShiftsLocalDateSchema,
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    label,
    staffId: ShiftsStaffIdSchema.nullable().default(null),
    note: note
      .nullable()
      .default(null)
      .transform((value) => (value ? value : null)),
  })
  .strict()
  .refine((value) => value.startTime !== value.endTime, {
    message: "Start and end times must differ",
    path: ["endTime"],
  });

/** A planned (not worked, not booked) shift. `staffId: null` is an open shift. */
export const PlannedShiftSchema = z
  .object({
    id: z.string().uuid(),
    date: ShiftsLocalDateSchema,
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    label,
    staffId: ShiftsStaffIdSchema.nullable(),
    note: note.nullable(),
  })
  .strict();

export const RosterPeriodStatusSchema = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

/** Working draft plus a pointer to its latest immutable publication. */
export const RosterPeriodSchema = z
  .object({
    id: z.string().uuid(),
    name,
    timezone: ShiftsTimezoneSchema,
    startDate: ShiftsLocalDateSchema,
    endDate: ShiftsLocalDateSchema,
    status: RosterPeriodStatusSchema,
    version: z.number().int().positive(),
    publishedVersion: z.number().int().positive().nullable(),
    publishedAt: z.string().datetime().nullable(),
    hasUnpublishedChanges: z.boolean(),
    shifts: z.array(PlannedShiftSchema).max(SHIFTS_LIMITS.shiftsPerPeriod),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    archivedAt: z.string().datetime().nullable(),
    /** SHIFT-02 coverage settings; not part of publications. Absent in older rows ⇒ empty. */
    coverageRequirements: z
      .array(CoverageRequirementSchema)
      .max(SHIFTS_COVERAGE_LIMITS.requirementsPerPeriod)
      .default([]),
    eligibility: z
      .array(ShiftEligibilitySchema)
      .max(SHIFTS_COVERAGE_LIMITS.eligibilityLabels)
      .default([]),
  })
  .strict();

/** Server-evaluated permissions for the caller; UI hints only, never authorization. */
export const ShiftsAccessSchema = z
  .object({
    canManage: z.boolean(),
    canPublish: z.boolean(),
  })
  .strict();

export const RosterPeriodViewSchema = RosterPeriodSchema.extend({
  access: ShiftsAccessSchema,
}).strict();

export const RosterPeriodSummarySchema = RosterPeriodSchema.omit({
  shifts: true,
  coverageRequirements: true,
  eligibility: true,
})
  .extend({
    shiftCount: z.number().int().nonnegative(),
    openShiftCount: z.number().int().nonnegative(),
  })
  .strict();

export const ListRosterPeriodsQuerySchema = z
  .object({
    status: z.enum(["ACTIVE", "DRAFT", "PUBLISHED", "ARCHIVED", "ALL"]).default("ACTIVE"),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const RosterPeriodListSchema = z
  .object({
    items: z.array(RosterPeriodSummarySchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    access: ShiftsAccessSchema,
  })
  .strict();

export const CreateRosterPeriodSchema = z
  .object({
    name,
    timezone: ShiftsTimezoneSchema,
    startDate: ShiftsLocalDateSchema,
    endDate: ShiftsLocalDateSchema,
  })
  .strict()
  .refine((value) => value.startDate <= value.endDate, {
    message: "The period must end on or after its start date",
    path: ["endDate"],
  });

export const RenameRosterPeriodSchema = z
  .object({ version: ShiftsExpectedVersionSchema, name })
  .strict();
export const ArchiveRosterPeriodSchema = z
  .object({ version: ShiftsExpectedVersionSchema })
  .strict();
export const AddPlannedShiftSchema = z
  .object({
    version: ShiftsExpectedVersionSchema,
    shift: PlannedShiftInputSchema,
    /** SHIFT-02: accept soft assignment warnings for a staffed shift. */
    acknowledgeWarnings: z.boolean().optional(),
  })
  .strict();
export const UpdatePlannedShiftSchema = AddPlannedShiftSchema;
export const RemovePlannedShiftSchema = z.object({ version: ShiftsExpectedVersionSchema }).strict();

export type PlannedShiftInput = z.input<typeof PlannedShiftInputSchema>;
export type PlannedShift = z.infer<typeof PlannedShiftSchema>;
export type RosterPeriodStatus = z.infer<typeof RosterPeriodStatusSchema>;
export type RosterPeriod = z.infer<typeof RosterPeriodSchema>;
export type RosterPeriodView = z.infer<typeof RosterPeriodViewSchema>;
export type RosterPeriodSummary = z.infer<typeof RosterPeriodSummarySchema>;
export type RosterPeriodList = z.infer<typeof RosterPeriodListSchema>;
export type ListRosterPeriodsQuery = z.infer<typeof ListRosterPeriodsQuerySchema>;
export type ShiftsAccess = z.infer<typeof ShiftsAccessSchema>;
export type CreateRosterPeriod = z.infer<typeof CreateRosterPeriodSchema>;
export type RenameRosterPeriod = z.infer<typeof RenameRosterPeriodSchema>;
export type AddPlannedShift = z.input<typeof AddPlannedShiftSchema>;
export type UpdatePlannedShift = z.input<typeof UpdatePlannedShiftSchema>;
