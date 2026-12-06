import type { TimeExportBatch, TimePeriod, TimePeriodSnapshot } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { TimeScope } from "./time-repository.port";

/**
 * Period review state, immutable approval snapshots and immutable export batches (TIME-03).
 * Writes must run inside `TimeRepositoryPort.transaction`, which holds the workspace lock.
 */
export interface TimePeriodRepositoryPort {
  period(
    scope: TimeScope,
    staffId: string,
    month: string,
    tx?: TransactionContext
  ): Promise<TimePeriod | null>;
  periodsForMonth(scope: TimeScope, month: string, tx?: TransactionContext): Promise<TimePeriod[]>;
  savePeriod(scope: TimeScope, period: TimePeriod, tx: TransactionContext): Promise<void>;
  snapshot(
    scope: TimeScope,
    id: string,
    tx?: TransactionContext
  ): Promise<TimePeriodSnapshot | null>;
  /** Snapshots are immutable: creating an existing id fails. */
  createSnapshot(
    scope: TimeScope,
    snapshot: TimePeriodSnapshot,
    tx: TransactionContext
  ): Promise<void>;
  /** Periods with these counted records in at least one approval snapshot. */
  periodsWithSnapshotRecords(
    scope: TimeScope,
    recordIds: readonly string[],
    tx?: TransactionContext
  ): Promise<Array<Pick<TimePeriodSnapshot, "staffId" | "month">>>;
  /** Export headers for one month, without CSV line chunks. */
  exportHeaders(
    scope: TimeScope,
    month: string,
    tx?: TransactionContext
  ): Promise<Omit<TimeExportBatch, "lines">[]>;
  /** All batches of one month, read by month key (never a scan of other months). */
  exportsForMonth(
    scope: TimeScope,
    month: string,
    tx?: TransactionContext
  ): Promise<TimeExportBatch[]>;
  /** Batch id per exported snapshot id; snapshots that were never exported are absent. */
  exportedBatchIds(
    scope: TimeScope,
    snapshotIds: readonly string[],
    tx?: TransactionContext
  ): Promise<Map<string, string>>;
  exportBatch(
    scope: TimeScope,
    id: string,
    tx?: TransactionContext
  ): Promise<TimeExportBatch | null>;
  /**
   * Batches are immutable: creating an existing id, or exporting a snapshot that is already in a
   * batch, fails. Lines are stored in chunks, so the batch size is not bounded by one value.
   */
  createExport(scope: TimeScope, batch: TimeExportBatch, tx: TransactionContext): Promise<void>;
}

export const TIME_PERIOD_REPOSITORY = Symbol("TIME_PERIOD_REPOSITORY");
