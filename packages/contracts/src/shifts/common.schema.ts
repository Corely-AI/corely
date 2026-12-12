import { z } from "zod";

/** Runtime app id and permission keys owned by the Shifts module. */
export const SHIFTS_APP_ID = "shifts";
export const ShiftsPermissions = {
  rosterRead: "shifts.roster.read",
  rosterManage: "shifts.roster.manage",
  rosterPublish: "shifts.roster.publish",
  selfRead: "shifts.self.read",
} as const;
export type ShiftsPermission = (typeof ShiftsPermissions)[keyof typeof ShiftsPermissions];

/** Bounded sizes for one workspace's roster records (ext.kv documents). */
export const SHIFTS_LIMITS = {
  periodDaysMax: 31,
  shiftsPerPeriod: 500,
  coverageRequirementsPerPeriod: 200,
  templateEntries: 50,
  publicationsPerPeriod: 200,
  templateHeadcountMax: 20,
  shiftLabelMax: 80,
  shiftNoteMax: 280,
  nameMax: 120,
  /** Real elapsed time; a civil overnight shift may gain an hour on a DST fold. */
  shiftMinutesMax: 24 * 60,
} as const;

/** Civil calendar date (`YYYY-MM-DD`) that exists in the proleptic Gregorian calendar. */
export const ShiftsLocalDateSchema = z.string().date();
/** Civil wall-clock time (`HH:mm`, 00:00–23:59). */
export const ShiftsLocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
/** IANA timezone accepted by the runtime `Intl` implementation. */
export const ShiftsTimezoneSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Use an IANA timezone");
/** People staff profile id (the People id format); Shifts stores references only. */
export const ShiftsStaffIdSchema = z.string().trim().min(1).max(160);
export const ShiftsIdempotencyKeyPattern = /^[\w-]{1,160}$/;
/** Expected working-draft version for optimistic concurrency. */
export const ShiftsExpectedVersionSchema = z.number().int().positive();

export type ShiftsLocalDate = z.infer<typeof ShiftsLocalDateSchema>;
export type ShiftsLocalTime = z.infer<typeof ShiftsLocalTimeSchema>;
