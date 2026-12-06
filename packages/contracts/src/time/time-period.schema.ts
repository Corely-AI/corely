import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";
import { TimeEntryTypeSchema, TimeMonthSchema, TimeMonthViewSchema } from "./working-time.schema";

// Monthly review periods of working time (TIME-03). A period is one staff member's calendar
// month in the workspace time zone. See docs/backend/working-time.md#review-periods.
const id = z.string().trim().min(1).max(160);
const instant = z.string().datetime();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const seconds = z.number().int().nonnegative();

/** `open` is implicit: a period without a stored row is open with version 0. */
export const TimePeriodStatusSchema = z.enum([
  "open",
  "approved",
  "returned",
  "changedAfterApproval",
]);
export type TimePeriodStatus = z.infer<typeof TimePeriodStatusSchema>;

/** Items that make approval impossible until they are resolved. */
export const TimePeriodBlockerSchema = z
  .object({
    code: z.enum(["pendingCorrection", "running", "invalid", "reviewRequired"]),
    recordId: id.nullable(),
    correctionId: id.nullable(),
    workDate: localDateSchema.nullable(),
  })
  .strict();
export type TimePeriodBlocker = z.infer<typeof TimePeriodBlockerSchema>;

/** Flags a reviewer may approve only after explicitly acknowledging them. */
export const TimePeriodWarningSchema = z
  .object({
    code: z.enum(["overlapping", "breakOutsideWork"]),
    recordId: id,
    workDate: localDateSchema,
  })
  .strict();
export type TimePeriodWarning = z.infer<typeof TimePeriodWarningSchema>;

export const TimePeriodReopenReasonSchema = z.enum([
  "correctionApproved",
  "sourceChanged",
  /** The workspace time zone differs from the one the period was approved in. */
  "timeZoneChanged",
]);
export type TimePeriodReopenReason = z.infer<typeof TimePeriodReopenReasonSchema>;

/** One effective record as approved: provenance, applied corrections and counted seconds. */
export const TimeSnapshotRecordSchema = z
  .object({
    recordId: id,
    providerEntryId: id.nullable(),
    sourceRevision: z.number().int().positive().nullable(),
    sourceRevisionHash: hash.nullable(),
    correctionIds: z.array(id),
    workDate: localDateSchema,
    type: TimeEntryTypeSchema,
    startAt: instant,
    endAt: instant.nullable(),
    countedSeconds: seconds,
    excluded: z.enum(["voided", "removedAtSource", "running", "invalid"]).nullable(),
  })
  .strict();
export type TimeSnapshotRecord = z.infer<typeof TimeSnapshotRecordSchema>;

export const TimeSnapshotDaySchema = z
  .object({
    workDate: localDateSchema,
    workedSeconds: seconds,
    breakSeconds: seconds,
    recordIds: z.array(id),
  })
  .strict();
export type TimeSnapshotDay = z.infer<typeof TimeSnapshotDaySchema>;

/** Canonical content of a period; its SHA-256 is the content/snapshot hash. */
export const TimePeriodContentSchema = z
  .object({
    schemaVersion: z.literal(1),
    staffId: id,
    month: TimeMonthSchema,
    timeZone: z.string().min(1).max(64),
    records: z.array(TimeSnapshotRecordSchema),
    days: z.array(TimeSnapshotDaySchema),
    workedSeconds: seconds,
    breakSeconds: seconds,
  })
  .strict();
export type TimePeriodContent = z.infer<typeof TimePeriodContentSchema>;

/** Immutable approval snapshot. A new approval creates a new version; old ones stay. */
export const TimePeriodSnapshotSchema = z
  .object({
    id,
    workspaceId: id,
    staffId: id,
    month: TimeMonthSchema,
    approvalVersion: z.number().int().positive(),
    content: TimePeriodContentSchema,
    snapshotHash: hash,
    acknowledgedWarnings: z.array(TimePeriodWarningSchema),
    approvedBy: id,
    approvedAt: instant,
  })
  .strict();
export type TimePeriodSnapshot = z.infer<typeof TimePeriodSnapshotSchema>;

export const TimePeriodEventSchema = z
  .object({
    type: z.enum(["approved", "returned", "reopened"]),
    at: instant,
    by: id.nullable(),
    periodVersion: z.number().int().positive(),
    approvalVersion: z.number().int().positive().nullable(),
    reasonCode: TimePeriodReopenReasonSchema.nullable(),
    /** Return note: private to the employee and reviewers. */
    note: z.string().max(1000).nullable(),
  })
  .strict();
export type TimePeriodEvent = z.infer<typeof TimePeriodEventSchema>;

/** Stored period state with its append-only history. */
export const TimePeriodSchema = z
  .object({
    id,
    workspaceId: id,
    staffId: id,
    month: TimeMonthSchema,
    status: TimePeriodStatusSchema,
    version: z.number().int().nonnegative(),
    latestApprovalVersion: z.number().int().nonnegative(),
    /** Capped by the domain (first event plus the latest ones), see PERIOD_HISTORY_LIMIT. */
    history: z.array(TimePeriodEventSchema).max(500),
  })
  .strict();
export type TimePeriod = z.infer<typeof TimePeriodSchema>;

export const TimePeriodViewSchema = z.object({
  staffId: id,
  month: TimeMonthSchema,
  timeZone: z.string(),
  status: TimePeriodStatusSchema,
  version: z.number().int().nonnegative(),
  contentHash: hash,
  workedSeconds: seconds,
  breakSeconds: seconds,
  blockers: z.array(TimePeriodBlockerSchema),
  warnings: z.array(TimePeriodWarningSchema),
  latestApproval: z
    .object({
      approvalVersion: z.number().int().positive(),
      snapshotId: id,
      snapshotHash: hash,
      approvedBy: id,
      approvedAt: instant,
      workedSeconds: seconds,
      breakSeconds: seconds,
      exportedBatchId: id.nullable(),
    })
    .nullable(),
  /** Latest return note while the period is returned; null for non-reviewers of others. */
  returnNote: z.string().nullable(),
  returnedAt: instant.nullable(),
  history: z.array(TimePeriodEventSchema),
  /** Caller may approve or return: has the review permission and it is not their own period. */
  canReview: z.boolean(),
  ownPeriod: z.boolean(),
});
export type TimePeriodView = z.infer<typeof TimePeriodViewSchema>;

export const TimeStaffMonthViewSchema = TimeMonthViewSchema.extend({
  period: TimePeriodViewSchema,
});
export type TimeStaffMonthView = z.infer<typeof TimeStaffMonthViewSchema>;

export const ApproveTimePeriodSchema = z
  .object({
    version: z.number().int().nonnegative(),
    contentHash: hash,
    acknowledgedWarnings: z.array(id).max(1000).default([]),
  })
  .strict();
/** Client body (acknowledgedWarnings may be omitted). */
export type ApproveTimePeriod = z.input<typeof ApproveTimePeriodSchema>;
export type ApproveTimePeriodInput = z.infer<typeof ApproveTimePeriodSchema>;

export const ReturnTimePeriodSchema = z
  .object({
    version: z.number().int().nonnegative(),
    note: z.string().trim().min(1).max(1000),
  })
  .strict();
export type ReturnTimePeriod = z.infer<typeof ReturnTimePeriodSchema>;

/** Period states of every staff member with a stored period in a month (overview badges). */
export const TimePeriodListSchema = z.object({
  month: TimeMonthSchema,
  items: z.array(
    z.object({
      staffId: id,
      status: TimePeriodStatusSchema,
      version: z.number().int().nonnegative(),
      latestApprovalVersion: z.number().int().nonnegative(),
      exported: z.boolean(),
    })
  ),
});
export type TimePeriodList = z.infer<typeof TimePeriodListSchema>;
