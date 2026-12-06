import { z } from "zod";
import {
  SHIFTS_LIMITS,
  ShiftsExpectedVersionSchema,
  ShiftsLocalDateSchema,
  ShiftsStaffIdSchema,
  ShiftsTimezoneSchema,
} from "./common.schema";
import { RosterChangeSummarySchema } from "./publication-changes.schema";
import { PlannedShiftSchema } from "./roster.schema";

/** Immutable snapshot of a roster period at publication time. History is never rewritten. */
export const RosterPublicationSchema = z
  .object({
    periodId: z.string().uuid(),
    version: z.number().int().positive(),
    publishedAt: z.string().datetime(),
    publishedByUserId: z.string().min(1),
    sourceDraftVersion: z.number().int().positive(),
    timezone: ShiftsTimezoneSchema,
    startDate: ShiftsLocalDateSchema,
    endDate: ShiftsLocalDateSchema,
    shifts: z.array(PlannedShiftSchema).max(SHIFTS_LIMITS.shiftsPerPeriod),
    /** Difference to the previous publication (SHIFT-03); absent on earlier snapshots. */
    changeSummary: RosterChangeSummarySchema.optional(),
  })
  .strict();

export const RosterPublicationSummarySchema = RosterPublicationSchema.omit({ shifts: true })
  .extend({ shiftCount: z.number().int().nonnegative() })
  .strict();

export const RosterPublicationListSchema = z
  .object({ items: z.array(RosterPublicationSummarySchema) })
  .strict();

export const PublishRosterPeriodSchema = z
  .object({ version: ShiftsExpectedVersionSchema })
  .strict();

export const SHIFTS_ROSTER_PUBLISHED_EVENT = "shifts.roster.published";
/** Outbox payload for `shifts.roster.published`; consumers converge on the latest version. */
export const ShiftsRosterPublishedEventSchema = z
  .object({
    workspaceId: z.string().min(1),
    periodId: z.string().uuid(),
    version: z.number().int().positive(),
    /** Staff whose own shifts changed against the previous publication (SHIFT-03). */
    affectedStaffIds: z.array(ShiftsStaffIdSchema).optional(),
  })
  .passthrough();

export type RosterPublication = z.infer<typeof RosterPublicationSchema>;
export type RosterPublicationSummary = z.infer<typeof RosterPublicationSummarySchema>;
export type RosterPublicationList = z.infer<typeof RosterPublicationListSchema>;
export type PublishRosterPeriod = z.infer<typeof PublishRosterPeriodSchema>;
export type ShiftsRosterPublishedEvent = z.infer<typeof ShiftsRosterPublishedEventSchema>;
