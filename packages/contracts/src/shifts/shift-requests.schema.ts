import { z } from "zod";
import {
  ShiftsLocalDateSchema,
  ShiftsLocalTimeSchema,
  ShiftsStaffIdSchema,
  ShiftsTimezoneSchema,
} from "./common.schema";
import { ShiftConflictCodeSchema } from "./coverage.schema";

/**
 * SHIFT-04: open-shift claims and manager-reviewed swaps are Requests (`SHIFT_CLAIM`,
 * `SHIFT_SWAP`). A draft references the published roster it was proposed against; it never
 * carries a reason or any personnel detail.
 */
const policyDocumentId = z.string().trim().min(1).max(160).nullable().default(null);
const publicationRef = {
  periodId: z.string().uuid(),
  shiftId: z.string().uuid(),
  /** Roster publication the requester saw; approval fails when the roster was republished. */
  publicationVersion: z.number().int().positive(),
  policyDocumentId,
};

/** Take a published open shift. */
export const ShiftClaimDraftSchema = z
  .object({ kind: z.literal("SHIFT_CLAIM"), ...publicationRef })
  .strict();

/**
 * Hand the requester's own published shift to `counterpartStaffId`; with `counterpartShiftId`
 * the requester takes that shift of the counterpart in return (an exchange).
 */
export const ShiftSwapDraftSchema = z
  .object({
    kind: z.literal("SHIFT_SWAP"),
    ...publicationRef,
    counterpartStaffId: ShiftsStaffIdSchema,
    counterpartShiftId: z.string().uuid().nullable().default(null),
  })
  .strict();

export const ShiftRequestDraftSchema = z.discriminatedUnion("kind", [
  ShiftClaimDraftSchema,
  ShiftSwapDraftSchema,
]);
export const SHIFT_REQUEST_KINDS = ["SHIFT_CLAIM", "SHIFT_SWAP"] as const;

/** Published shift fields shown to the participants and the reviewer. */
export const ShiftRequestShiftSchema = z
  .object({
    id: z.string().uuid(),
    date: ShiftsLocalDateSchema,
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    label: z.string(),
  })
  .strict();

/**
 * Read-only context of a shift request: the affected published shifts and the participants'
 * display names. `currentVersion` lets the reviewer see that the roster was republished.
 */
export const ShiftRequestContextSchema = z.discriminatedUnion("state", [
  z
    .object({
      state: z.literal("available"),
      periodId: z.string().uuid(),
      periodName: z.string(),
      timezone: ShiftsTimezoneSchema,
      requestedVersion: z.number().int().positive(),
      currentVersion: z.number().int().positive().nullable(),
      /** Null when the shift is not part of the requested publication. */
      shift: ShiftRequestShiftSchema.nullable(),
      requesterName: z.string().nullable(),
      counterpartName: z.string().nullable(),
      counterpartShift: ShiftRequestShiftSchema.nullable(),
    })
    .strict(),
  z.object({ state: z.literal("unavailable") }).strict(),
]);

/** Why Shifts refused to apply an approved request; coarse on purpose (no personnel detail). */
export const ShiftRequestRejectionSchema = z.enum([
  "SHIFT_UNAVAILABLE",
  "ROSTER_CHANGED",
  "UNPUBLISHED_DRAFT_CHANGES",
  "ASSIGNMENT_BLOCKED",
  "NOT_PERMITTED",
]);

export const MyOpenShiftsQuerySchema = z
  .object({ from: ShiftsLocalDateSchema.optional(), to: ShiftsLocalDateSchema.optional() })
  .strict();

/**
 * A published open shift the caller may claim: eligible for its position, not started and
 * free of blocking conflicts for the caller. `warnings` are the caller's own soft conflicts.
 */
export const ClaimableShiftSchema = z
  .object({
    periodId: z.string().uuid(),
    periodName: z.string(),
    timezone: ShiftsTimezoneSchema,
    publicationVersion: z.number().int().positive(),
    shift: ShiftRequestShiftSchema,
    warnings: z.array(ShiftConflictCodeSchema),
  })
  .strict();

export const ClaimableShiftListSchema = z
  .object({
    linked: z.boolean(),
    from: ShiftsLocalDateSchema,
    to: ShiftsLocalDateSchema,
    evaluatedAt: z.string().datetime(),
    items: z.array(ClaimableShiftSchema),
  })
  .strict();

export const SwapOptionsQuerySchema = z
  .object({ periodId: z.string().uuid(), shiftId: z.string().uuid() })
  .strict();

/**
 * Colleagues eligible for the requester's shift position, with their published shifts in the
 * same period that the requester is eligible for (for an exchange). Availability is not shown:
 * absences and working patterns stay private and are checked when the manager approves.
 */
export const SwapOptionsSchema = z
  .object({
    periodId: z.string().uuid(),
    publicationVersion: z.number().int().positive(),
    shift: ShiftRequestShiftSchema,
    evaluatedAt: z.string().datetime(),
    colleagues: z.array(
      z
        .object({
          staffId: ShiftsStaffIdSchema,
          displayName: z.string(),
          shifts: z.array(ShiftRequestShiftSchema),
        })
        .strict()
    ),
  })
  .strict();

export type ShiftClaimDraft = z.infer<typeof ShiftClaimDraftSchema>;
export type ShiftSwapDraft = z.infer<typeof ShiftSwapDraftSchema>;
export type ShiftRequestDraft = z.infer<typeof ShiftRequestDraftSchema>;
export type ShiftRequestKind = ShiftRequestDraft["kind"];
export type ShiftRequestShift = z.infer<typeof ShiftRequestShiftSchema>;
export type ShiftRequestContext = z.infer<typeof ShiftRequestContextSchema>;
export type ShiftRequestRejection = z.infer<typeof ShiftRequestRejectionSchema>;
export type MyOpenShiftsQuery = z.infer<typeof MyOpenShiftsQuerySchema>;
export type ClaimableShift = z.infer<typeof ClaimableShiftSchema>;
export type ClaimableShiftList = z.infer<typeof ClaimableShiftListSchema>;
export type SwapOptionsQuery = z.infer<typeof SwapOptionsQuerySchema>;
export type SwapOptions = z.infer<typeof SwapOptionsSchema>;
