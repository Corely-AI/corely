import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";
import { TimeMonthSchema } from "./working-time.schema";
import { TimePeriodStatusSchema } from "./time-period.schema";

// Immutable export batches of approved working time (TIME-03). CSV schema v1 is rendered
// deterministically from the stored batch; see docs/backend/working-time.md#export-csv-schema-v1.
const id = z.string().trim().min(1).max(160);
const instant = z.string().datetime();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
/** Seconds; adjustment lines carry signed deltas. */
const signedSeconds = z.number().int();

export const TimeExportLineTypeSchema = z.enum(["period", "adjustment"]);
export type TimeExportLineType = z.infer<typeof TimeExportLineTypeSchema>;

export const TimeExportLineSchema = z
  .object({
    lineId: id,
    lineNo: z.number().int().positive(),
    lineType: TimeExportLineTypeSchema,
    staffId: id,
    staffName: z.string().max(200),
    month: TimeMonthSchema,
    timeZone: z.string().min(1).max(64),
    workDate: localDateSchema,
    workedSeconds: signedSeconds,
    breakSeconds: signedSeconds,
    sourceRecordIds: z.array(id),
    snapshotId: id,
    snapshotHash: hash,
    approvalVersion: z.number().int().positive(),
    /** Adjustment lines reference the batch and line they correct (line null for a new day). */
    adjustsBatchId: id.nullable(),
    adjustsLineId: id.nullable(),
  })
  .strict();
export type TimeExportLine = z.infer<typeof TimeExportLineSchema>;

/** One approved period (snapshot) included in a batch. A snapshot belongs to one batch only. */
export const TimeExportPeriodSchema = z
  .object({
    staffId: id,
    staffName: z.string().max(200),
    snapshotId: id,
    snapshotHash: hash,
    approvalVersion: z.number().int().positive(),
    kind: TimeExportLineTypeSchema,
    previousSnapshotId: id.nullable(),
    previousBatchId: id.nullable(),
    lineCount: z.number().int().nonnegative(),
    workedSeconds: signedSeconds,
    breakSeconds: signedSeconds,
  })
  .strict();
export type TimeExportPeriod = z.infer<typeof TimeExportPeriodSchema>;

export const TimeExportTotalsSchema = z
  .object({
    staffCount: z.number().int().nonnegative(),
    lineCount: z.number().int().nonnegative(),
    periodLines: z.number().int().nonnegative(),
    adjustmentLines: z.number().int().nonnegative(),
    workedSeconds: signedSeconds,
    breakSeconds: signedSeconds,
  })
  .strict();
export type TimeExportTotals = z.infer<typeof TimeExportTotalsSchema>;

const RelatedBatchSchema = z.object({
  id,
  month: TimeMonthSchema,
  sequence: z.number().int().positive(),
});
const ReconciliationSnapshotSchema = z.object({ snapshotId: id, month: TimeMonthSchema });

export const TimeExportBatchSchema = z
  .object({
    id,
    workspaceId: id,
    month: TimeMonthSchema,
    /** 1, 2, 3 … per workspace month, assigned under the workspace lock. */
    sequence: z.number().int().positive(),
    schemaVersion: z.literal(1),
    timeZone: z.string().min(1).max(64),
    createdBy: id,
    createdAt: instant,
    periods: z.array(TimeExportPeriodSchema),
    lines: z.array(TimeExportLineSchema),
    totals: TimeExportTotalsSchema,
    relatedBatches: z.array(RelatedBatchSchema).optional(),
    offset: z.literal(true).optional(),
  })
  .strict();
export type TimeExportBatch = z.infer<typeof TimeExportBatchSchema>;

/**
 * Periods per batch, bounding the export transaction and the confirmation step. Batch lines are
 * stored in chunks, so a batch is not limited by the 1 MiB extension-storage value size.
 */
export const TIME_EXPORT_MAX_PERIODS = 50;

export const CreateTimeExportSchema = z
  .object({
    month: TimeMonthSchema,
    /** Snapshots the caller reviewed as ready; each is revalidated on the server. */
    snapshotIds: z.array(id).min(1).max(TIME_EXPORT_MAX_PERIODS),
    reconciliationSnapshotIds: z.array(id).max(TIME_EXPORT_MAX_PERIODS).optional(),
    offsetBatchId: id.optional(),
  })
  .strict();
export type CreateTimeExport = z.infer<typeof CreateTimeExportSchema>;

export const TimeExportReadySchema = z.object({
  staffId: id,
  staffName: z.string(),
  snapshotId: id,
  snapshotHash: hash,
  approvalVersion: z.number().int().positive(),
  approvedAt: instant,
  kind: TimeExportLineTypeSchema,
  previousBatchId: id.nullable(),
  reconciliation: z.array(ReconciliationSnapshotSchema).optional(),
  attributionOnly: z.boolean().optional(),
  workedSeconds: z.number().int().nonnegative(),
  breakSeconds: z.number().int().nonnegative(),
});
export type TimeExportReady = z.infer<typeof TimeExportReadySchema>;

export const TimeExportOverviewSchema = z.object({
  month: TimeMonthSchema,
  timeZone: z.string(),
  ready: z.array(TimeExportReadySchema),
  /** Periods without an eligible approval, including approvals waiting for another month. */
  notReady: z.array(
    z.object({
      staffId: id,
      staffName: z.string(),
      status: TimePeriodStatusSchema,
      blockedByMonths: z.array(TimeMonthSchema).optional(),
      blockedByPeriods: z
        .array(z.object({ staffId: id, staffName: z.string(), month: TimeMonthSchema }))
        .optional(),
      offset: z.object({ snapshotId: id, previousBatchId: id }).optional(),
    })
  ),
  /**
   * Re-approved periods whose daily totals and cross-zone attribution require no new export.
   * The earlier batch still covers them.
   */
  unchanged: z.array(
    z.object({
      staffId: id,
      staffName: z.string(),
      snapshotId: id,
      approvalVersion: z.number().int().positive(),
      exportedBatchId: id,
    })
  ),
  batches: z.array(TimeExportBatchSchema),
  evaluatedAt: instant,
});
export type TimeExportOverview = z.infer<typeof TimeExportOverviewSchema>;
