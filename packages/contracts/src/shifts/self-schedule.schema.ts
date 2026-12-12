import { z } from "zod";
import {
  SHIFTS_LIMITS,
  ShiftsExpectedVersionSchema,
  ShiftsLocalDateSchema,
  ShiftsLocalTimeSchema,
  ShiftsTimezoneSchema,
} from "./common.schema";

/** Longest range one self-service request may cover, in civil days. */
export const MY_SHIFTS_RANGE_DAYS_MAX = 62;

export const MyShiftsQuerySchema = z
  .object({ from: ShiftsLocalDateSchema.optional(), to: ShiftsLocalDateSchema.optional() })
  .strict();

/** Marker against the previous publication of the same period (`ADDED` on the first one). */
export const MyShiftChangeSchema = z.enum(["ADDED", "CHANGED"]);

const ownShift = {
  id: z.string().uuid(),
  date: ShiftsLocalDateSchema,
  startTime: ShiftsLocalTimeSchema,
  endTime: ShiftsLocalTimeSchema,
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  label: z.string(),
};

/** One of the caller's own published shifts. Never carries other staff references. */
export const MyShiftSchema = z
  .object({
    ...ownShift,
    note: z.string().max(SHIFTS_LIMITS.shiftNoteMax).nullable(),
    change: MyShiftChangeSchema.nullable(),
  })
  .strict();

/** A shift the caller had in the previous publication that the latest one removed or reassigned. */
export const MyRemovedShiftSchema = z.object(ownShift).strict();

export const MyRosterPeriodSchema = z
  .object({
    periodId: z.string().uuid(),
    name: z.string(),
    timezone: ShiftsTimezoneSchema,
    startDate: ShiftsLocalDateSchema,
    endDate: ShiftsLocalDateSchema,
    publishedVersion: z.number().int().positive(),
    previousVersion: z.number().int().positive().nullable(),
    publishedAt: z.string().datetime(),
    shifts: z.array(MyShiftSchema),
    removedShifts: z.array(MyRemovedShiftSchema),
  })
  .strict();

/**
 * Staff self-service schedule: the latest publication of each non-archived period overlapping
 * the range. `linked: false` when the caller has no active People staff profile.
 */
export const MyShiftsViewSchema = z
  .object({
    linked: z.boolean(),
    from: ShiftsLocalDateSchema,
    to: ShiftsLocalDateSchema,
    evaluatedAt: z.string().datetime(),
    periods: z.array(MyRosterPeriodSchema),
  })
  .strict();

/** The caller's own Shifts notification choice; there is no platform-wide preference store. */
export const MyShiftsPreferencesSchema = z
  .object({
    version: z.number().int().positive(),
    publicationNotifications: z.boolean(),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();

export const UpdateMyShiftsPreferencesSchema = z
  .object({ version: ShiftsExpectedVersionSchema, publicationNotifications: z.boolean() })
  .strict();

export const SHIFTS_PUBLICATION_NOTIFICATION_TYPE = "shifts.roster.published";

export type MyShiftsQuery = z.infer<typeof MyShiftsQuerySchema>;
export type MyShiftChange = z.infer<typeof MyShiftChangeSchema>;
export type MyShift = z.infer<typeof MyShiftSchema>;
export type MyRemovedShift = z.infer<typeof MyRemovedShiftSchema>;
export type MyRosterPeriod = z.infer<typeof MyRosterPeriodSchema>;
export type MyShiftsView = z.infer<typeof MyShiftsViewSchema>;
export type MyShiftsPreferences = z.infer<typeof MyShiftsPreferencesSchema>;
export type UpdateMyShiftsPreferences = z.infer<typeof UpdateMyShiftsPreferencesSchema>;
