import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

// Working-time records imported from a provider and corrected through an append-only overlay.
// See docs/backend/working-time.md for the authority, timezone and visibility rules.
const id = z.string().trim().min(1).max(160);
const instant = z.string().datetime();
const reason = z.string().trim().min(1).max(500);
const MAX_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const TimeEntryTypeSchema = z.enum(["REGULAR", "BREAK", "HOLIDAY", "TIME_OFF"]);
export type TimeEntryType = z.infer<typeof TimeEntryTypeSchema>;

export const TimeMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM");

export const TimeIntervalSchema = z
  .object({ startAt: instant, endAt: instant.nullable(), type: TimeEntryTypeSchema })
  .strict();
export type TimeInterval = z.infer<typeof TimeIntervalSchema>;

/** One immutable provider revision of an imported entry. */
export const TimeSourceRevisionSchema = TimeIntervalSchema.extend({
  revision: z.number().int().positive(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  description: z.string().max(500).nullable(),
  seenAt: instant,
}).strict();
export type TimeSourceRevision = z.infer<typeof TimeSourceRevisionSchema>;

/** Stored imported record. Revisions are append-only; Corely never edits them in place. */
export const TimeRecordSchema = z
  .object({
    id,
    workspaceId: id,
    staffId: id,
    provider: z.literal("clockify"),
    connectionId: id,
    providerWorkspaceId: id,
    providerEntryId: id,
    providerUserId: id,
    firstSeenAt: instant,
    lastSeenAt: instant,
    removedAtSource: instant.nullable(),
    revisions: z.array(TimeSourceRevisionSchema).min(1).max(200),
  })
  .strict();
export type TimeRecord = z.infer<typeof TimeRecordSchema>;

export const TimeCorrectionKindSchema = z.enum(["adjust", "add", "void"]);
export type TimeCorrectionKind = z.infer<typeof TimeCorrectionKindSchema>;
export const TimeCorrectionStatusSchema = z.enum(["pending", "approved", "rejected"]);
export type TimeCorrectionStatus = z.infer<typeof TimeCorrectionStatusSchema>;

/** Stored correction request and its decision trail. */
export const TimeCorrectionSchema = z
  .object({
    id,
    workspaceId: id,
    staffId: id,
    recordId: id.nullable(),
    kind: TimeCorrectionKindSchema,
    proposed: TimeIntervalSchema.nullable(),
    original: TimeIntervalSchema.nullable(),
    basedOnRevision: z.number().int().positive().nullable(),
    reason,
    status: TimeCorrectionStatusSchema,
    requestedBy: id,
    requestedAt: instant,
    decidedBy: id.nullable(),
    decidedAt: instant.nullable(),
    decisionNote: z.string().max(1000).nullable(),
    decisionSequence: z.number().int().positive().optional(),
    version: z.number().int().positive(),
  })
  .strict();
export type TimeCorrection = z.infer<typeof TimeCorrectionSchema>;

const closedInterval = { startAt: instant, endAt: instant, type: TimeEntryTypeSchema };
export const RequestTimeCorrectionSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("adjust"), recordId: id, ...closedInterval, reason }).strict(),
    z.object({ kind: z.literal("add"), ...closedInterval, reason }).strict(),
    z.object({ kind: z.literal("void"), recordId: id, reason }).strict(),
  ])
  .superRefine((value, ctx) => {
    if (value.kind === "void") {
      return;
    }
    const length = Date.parse(value.endAt) - Date.parse(value.startAt);
    if (!(length > 0) || length > MAX_INTERVAL_MS) {
      ctx.addIssue({ code: "custom", message: "End must be after start and within 24 hours" });
    }
  });
export type RequestTimeCorrection = z.infer<typeof RequestTimeCorrectionSchema>;

export const DecideTimeCorrectionSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().max(1000).nullable().default(null),
    version: z.number().int().positive(),
  })
  .strict();
export type DecideTimeCorrection = z.infer<typeof DecideTimeCorrectionSchema>;

export const TimeRecordFlagSchema = z.enum([
  "running",
  "invalid",
  "overlapping",
  "breakOutsideWork",
  "crossesMidnight",
  "removedAtSource",
  "reviewRequired",
  "voided",
]);
export type TimeRecordFlag = z.infer<typeof TimeRecordFlagSchema>;

export const TimeSyncErrorSchema = z.enum([
  "auth",
  "rate_limited",
  "unavailable",
  "invalid_response",
  "not_configured",
]);
export type TimeSyncError = z.infer<typeof TimeSyncErrorSchema>;

export const TimeFreshnessSchema = z.object({
  provider: z.literal("clockify"),
  connectionStatus: z.enum(["none", "active", "invalid", "disabled"]),
  lastAttemptAt: instant.nullable(),
  lastSuccessfulSyncAt: instant.nullable(),
  lastError: TimeSyncErrorSchema.nullable(),
  partial: z.boolean(),
  windowFrom: instant.nullable(),
  windowTo: instant.nullable(),
});
export type TimeFreshness = z.infer<typeof TimeFreshnessSchema>;

export const TimeRecordViewSchema = z.object({
  id,
  staffId: id,
  workDate: localDateSchema,
  origin: z.enum(["provider", "manual"]),
  source: z
    .object({
      provider: z.literal("clockify"),
      providerEntryId: id,
      providerUserId: id,
      providerWorkspaceId: id,
      connectionId: id,
      revision: z.number().int().positive(),
      revisionCount: z.number().int().positive(),
      firstSeenAt: instant,
      lastSeenAt: instant,
      removedAtSource: instant.nullable(),
    })
    .nullable(),
  original: TimeIntervalSchema.nullable(),
  effective: TimeIntervalSchema,
  description: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  countedSeconds: z.number().int().nonnegative(),
  flags: z.array(TimeRecordFlagSchema),
  corrected: z.boolean(),
  pendingCorrectionId: id.nullable(),
  sourceHistory: z.array(
    TimeIntervalSchema.extend({ revision: z.number().int(), seenAt: instant })
  ),
});
export type TimeRecordView = z.infer<typeof TimeRecordViewSchema>;

export const TimeDaySchema = z.object({
  workDate: localDateSchema,
  workedSeconds: z.number().int().nonnegative(),
  breakSeconds: z.number().int().nonnegative(),
  records: z.array(TimeRecordViewSchema),
});
export type TimeDay = z.infer<typeof TimeDaySchema>;

/** Reason and note are null unless the caller is the requester or a reviewer. */
export const TimeCorrectionViewSchema = TimeCorrectionSchema.omit({ reason: true }).extend({
  reason: z.string().nullable(),
  staffName: z.string(),
  workDate: localDateSchema.nullable(),
});
export type TimeCorrectionView = z.infer<typeof TimeCorrectionViewSchema>;

export const TimeMonthViewSchema = z.object({
  staff: z.object({ id, displayName: z.string() }),
  month: TimeMonthSchema,
  timeZone: z.string(),
  linked: z.boolean(),
  workedSeconds: z.number().int().nonnegative(),
  breakSeconds: z.number().int().nonnegative(),
  days: z.array(TimeDaySchema),
  corrections: z.array(TimeCorrectionViewSchema),
  freshness: TimeFreshnessSchema,
  canCorrect: z.boolean(),
  evaluatedAt: instant,
});
export type TimeMonthView = z.infer<typeof TimeMonthViewSchema>;

export const TimeStaffOverviewSchema = z.object({
  month: TimeMonthSchema,
  timeZone: z.string(),
  freshness: TimeFreshnessSchema,
  pendingCorrections: z.number().int().nonnegative(),
  canReview: z.boolean(),
  items: z.array(
    z.object({
      staffId: id,
      displayName: z.string(),
      linked: z.boolean(),
      workedSeconds: z.number().int().nonnegative(),
      breakSeconds: z.number().int().nonnegative(),
      flaggedRecords: z.number().int().nonnegative(),
      pendingCorrections: z.number().int().nonnegative(),
    })
  ),
});
export type TimeStaffOverview = z.infer<typeof TimeStaffOverviewSchema>;

export const TimeCorrectionInboxSchema = z.object({
  items: z.array(TimeCorrectionViewSchema),
  evaluatedAt: instant,
});
export type TimeCorrectionInbox = z.infer<typeof TimeCorrectionInboxSchema>;

export const TimeMonthQuerySchema = z.object({ month: TimeMonthSchema.optional() }).strict();
