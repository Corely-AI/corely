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
  periodsForStaff(
    scope: TimeScope,
    staffId: string,
    tx?: TransactionContext
  ): Promise<TimePeriod[]>;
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
  exportsForMonth(
    scope: TimeScope,
    month: string,
    tx?: TransactionContext
  ): Promise<TimeExportBatch[]>;
  exportBatch(
    scope: TimeScope,
    id: string,
    tx?: TransactionContext
  ): Promise<TimeExportBatch | null>;
  /** Batches are immutable: creating an existing id fails. */
  createExport(scope: TimeScope, batch: TimeExportBatch, tx: TransactionContext): Promise<void>;
}

export const TIME_PERIOD_REPOSITORY = Symbol("TIME_PERIOD_REPOSITORY");
