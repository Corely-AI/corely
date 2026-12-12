import { z } from "zod";
import { SHIFTS_LIMITS, ShiftsExpectedVersionSchema, ShiftsStaffIdSchema } from "./common.schema";

const shiftIds = z.array(z.string().uuid()).max(SHIFTS_LIMITS.shiftsPerPeriod * 2);

/**
 * Shift ids that changed for one assignee (or for open shifts) between two publications.
 * Reassigning a shift is `removed` for the previous assignee and `added` for the new one.
 */
export const RosterShiftChangeSetSchema = z
  .object({ added: shiftIds, removed: shiftIds, changed: shiftIds })
  .strict();

export const RosterStaffChangeSchema = RosterShiftChangeSetSchema.extend({
  staffId: ShiftsStaffIdSchema,
}).strict();

/**
 * Deterministic difference between a publication and the publication it replaces
 * (`previousVersion: null` for the first one, where every shift is `added`). References only:
 * staff ids and shift ids, never personnel details.
 */
export const RosterChangeSummarySchema = z
  .object({
    previousVersion: z.number().int().positive().nullable(),
    staff: z.array(RosterStaffChangeSchema),
    openShifts: RosterShiftChangeSetSchema,
    totals: z
      .object({
        added: z.number().int().nonnegative(),
        removed: z.number().int().nonnegative(),
        changed: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

/** What publishing the current working draft would change; computed, never stored. */
export const RosterPublishPreviewSchema = z
  .object({
    periodId: z.string().uuid(),
    draftVersion: ShiftsExpectedVersionSchema,
    nextVersion: z.number().int().positive(),
    hasUnpublishedChanges: z.boolean(),
    changeSummary: RosterChangeSummarySchema,
    evaluatedAt: z.string().datetime(),
  })
  .strict();

export type RosterShiftChangeSet = z.infer<typeof RosterShiftChangeSetSchema>;
export type RosterStaffChange = z.infer<typeof RosterStaffChangeSchema>;
export type RosterChangeSummary = z.infer<typeof RosterChangeSummarySchema>;
export type RosterPublishPreview = z.infer<typeof RosterPublishPreviewSchema>;
