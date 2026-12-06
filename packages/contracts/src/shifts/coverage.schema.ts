import { z } from "zod";
import {
  SHIFTS_LIMITS,
  ShiftsExpectedVersionSchema,
  ShiftsLocalDateSchema,
  ShiftsLocalTimeSchema,
  ShiftsStaffIdSchema,
  ShiftsTimezoneSchema,
} from "./common.schema";

/** Bounds for coverage settings stored on a roster period (SHIFT-02). */
export const SHIFTS_COVERAGE_LIMITS = {
  requirementsPerPeriod: SHIFTS_LIMITS.coverageRequirementsPerPeriod,
  requiredMax: 50,
  eligibilityLabels: 200,
  eligibleStaffPerLabel: 200,
} as const;

const label = z.string().trim().min(1).max(SHIFTS_LIMITS.shiftLabelMax);

/**
 * Manager-entered coverage need: how many people with `label` are required for the civil
 * interval. `endTime <= startTime` ends on the next civil day; equal times are rejected.
 */
export const CoverageRequirementInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    date: ShiftsLocalDateSchema,
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    label,
    required: z.number().int().min(1).max(SHIFTS_COVERAGE_LIMITS.requiredMax),
  })
  .strict()
  .refine((value) => value.startTime !== value.endTime, {
    message: "Start and end times must differ",
    path: ["endTime"],
  });

/** Stored requirement; `startsAt`/`endsAt` are server-derived in the period timezone. */
export const CoverageRequirementSchema = z
  .object({
    id: z.string().uuid(),
    date: ShiftsLocalDateSchema,
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    label,
    required: z.number().int().min(1).max(SHIFTS_COVERAGE_LIMITS.requiredMax),
  })
  .strict();

/**
 * Staff allowed to work shifts with `label` (matched trimmed and case-insensitively). A label with
 * no entry may be staffed by any active staff member.
 */
export const ShiftEligibilitySchema = z
  .object({
    label,
    staffIds: z.array(ShiftsStaffIdSchema).min(1).max(SHIFTS_COVERAGE_LIMITS.eligibleStaffPerLabel),
  })
  .strict();

export const UpdateCoverageRequirementsSchema = z
  .object({
    version: ShiftsExpectedVersionSchema,
    requirements: z
      .array(CoverageRequirementInputSchema)
      .max(SHIFTS_COVERAGE_LIMITS.requirementsPerPeriod),
  })
  .strict();

export const UpdateShiftEligibilitySchema = z
  .object({
    version: ShiftsExpectedVersionSchema,
    eligibility: z.array(ShiftEligibilitySchema).max(SHIFTS_COVERAGE_LIMITS.eligibilityLabels),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.eligibility.map((entry) => entry.label.trim().toLowerCase())).size ===
      value.eligibility.length,
    { message: "Each label may appear only once", path: ["eligibility"] }
  );

/** Assigns `staffId` to a draft shift. Soft warnings require explicit acknowledgement. */
export const AssignShiftSchema = z
  .object({
    version: ShiftsExpectedVersionSchema,
    staffId: ShiftsStaffIdSchema,
    acknowledgeWarnings: z.boolean().default(false),
  })
  .strict();
export const UnassignShiftSchema = z.object({ version: ShiftsExpectedVersionSchema }).strict();

/**
 * Deterministic conflict codes. BLOCKING: OVERLAP, APPROVED_ABSENCE, ARCHIVED_STAFF, NOT_ELIGIBLE.
 * WARNING (needs `acknowledgeWarnings: true`): OUTSIDE_WORKING_PATTERN, PATTERN_NOT_EFFECTIVE.
 */
export const ShiftConflictCodeSchema = z.enum([
  "OVERLAP",
  "APPROVED_ABSENCE",
  "ARCHIVED_STAFF",
  "NOT_ELIGIBLE",
  "OUTSIDE_WORKING_PATTERN",
  "PATTERN_NOT_EFFECTIVE",
]);
export const ShiftConflictSeveritySchema = z.enum(["BLOCKING", "WARNING"]);

/**
 * Where a conflict comes from. `people.absence` carries the People record id only — never the
 * absence kind, reason or notes.
 */
export const ShiftConflictSourceSchema = z
  .object({
    type: z.enum([
      "shifts.shift",
      "shifts.eligibility",
      "people.absence",
      "people.working-pattern",
      "people.staff",
    ]),
    id: z.string(),
    /** Roster period of a `shifts.shift` source; null for other sources. */
    periodId: z.string().nullable(),
  })
  .strict();

export const ShiftConflictSchema = z
  .object({
    code: ShiftConflictCodeSchema,
    severity: ShiftConflictSeveritySchema,
    /** Neutral English explanation; clients localize by `code`. */
    message: z.string(),
    source: ShiftConflictSourceSchema,
    /** The conflicting part of the shift, when the rule is time-based. */
    startsAt: z.string().datetime().nullable(),
    endsAt: z.string().datetime().nullable(),
  })
  .strict();

export const ShiftConflictListSchema = z
  .object({
    shiftId: z.string().uuid(),
    staffId: ShiftsStaffIdSchema,
    conflicts: z.array(ShiftConflictSchema),
  })
  .strict();

export const CoverageRequirementStatusSchema = CoverageRequirementSchema.omit({ id: true })
  .extend({
    requirementId: z.string().uuid(),
    /** Matching assigned shifts without blocking conflicts. */
    assigned: z.number().int().nonnegative(),
    /** Matching assigned shifts that have blocking conflicts (not counted as coverage). */
    blocked: z.number().int().nonnegative(),
    /** Matching open shifts (no staff yet). */
    open: z.number().int().nonnegative(),
    gap: z.number().int().nonnegative(),
    surplus: z.number().int().nonnegative(),
    status: z.enum(["COVERED", "UNDERSTAFFED"]),
    assignedShiftIds: z.array(z.string().uuid()),
    blockedShiftIds: z.array(z.string().uuid()),
    openShiftIds: z.array(z.string().uuid()),
  })
  .strict();

export const RosterCoverageTotalsSchema = z
  .object({
    requirements: z.number().int().nonnegative(),
    requirementsWithGap: z.number().int().nonnegative(),
    required: z.number().int().nonnegative(),
    assigned: z.number().int().nonnegative(),
    open: z.number().int().nonnegative(),
    gap: z.number().int().nonnegative(),
    shifts: z.number().int().nonnegative(),
    openShifts: z.number().int().nonnegative(),
    shiftsWithBlockingConflicts: z.number().int().nonnegative(),
    shiftsWithWarnings: z.number().int().nonnegative(),
  })
  .strict();

/** Deterministic coverage evaluation of a period's working draft at `evaluatedAt`. */
export const RosterCoverageSchema = z
  .object({
    periodId: z.string().uuid(),
    periodVersion: z.number().int().positive(),
    timezone: ShiftsTimezoneSchema,
    evaluatedAt: z.string().datetime(),
    requirements: z.array(CoverageRequirementStatusSchema),
    shiftConflicts: z.array(ShiftConflictListSchema),
    totals: RosterCoverageTotalsSchema,
    /** Rules applied; no AI allocation or ranking is involved. */
    method: z.literal("deterministic-rules"),
  })
  .strict();

/** One staff option for an assignment, evaluated with the same conflict rules. */
export const ShiftCandidateSchema = z
  .object({
    staffId: ShiftsStaffIdSchema,
    displayName: z.string(),
    current: z.boolean(),
    eligible: z.boolean(),
    /** No blocking conflict; warnings may still need acknowledgement. */
    assignable: z.boolean(),
    conflicts: z.array(ShiftConflictSchema),
  })
  .strict();

export const ShiftCandidateListSchema = z
  .object({
    periodId: z.string().uuid(),
    periodVersion: z.number().int().positive(),
    shiftId: z.string().uuid(),
    evaluatedAt: z.string().datetime(),
    items: z.array(ShiftCandidateSchema),
  })
  .strict();

/** Error `data` of a rejected assignment (`Shifts:ASSIGNMENT_BLOCKED` / `WARNINGS_UNACKNOWLEDGED`). */
export const ShiftAssignmentRejectionSchema = z
  .object({ conflicts: z.array(ShiftConflictSchema) })
  .strict();

export type CoverageRequirementInput = z.input<typeof CoverageRequirementInputSchema>;
export type CoverageRequirement = z.infer<typeof CoverageRequirementSchema>;
export type ShiftEligibility = z.infer<typeof ShiftEligibilitySchema>;
export type UpdateCoverageRequirements = z.input<typeof UpdateCoverageRequirementsSchema>;
export type UpdateShiftEligibility = z.input<typeof UpdateShiftEligibilitySchema>;
export type AssignShift = z.input<typeof AssignShiftSchema>;
export type ShiftConflictCode = z.infer<typeof ShiftConflictCodeSchema>;
export type ShiftConflictSeverity = z.infer<typeof ShiftConflictSeveritySchema>;
export type ShiftConflictSource = z.infer<typeof ShiftConflictSourceSchema>;
export type ShiftConflict = z.infer<typeof ShiftConflictSchema>;
export type ShiftConflictList = z.infer<typeof ShiftConflictListSchema>;
export type CoverageRequirementStatus = z.infer<typeof CoverageRequirementStatusSchema>;
export type RosterCoverageTotals = z.infer<typeof RosterCoverageTotalsSchema>;
export type RosterCoverage = z.infer<typeof RosterCoverageSchema>;
export type ShiftCandidate = z.infer<typeof ShiftCandidateSchema>;
export type ShiftCandidateList = z.infer<typeof ShiftCandidateListSchema>;
export type ShiftAssignmentRejection = z.infer<typeof ShiftAssignmentRejectionSchema>;
