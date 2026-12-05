import type {
  TimeCorrection,
  TimeRecord,
  TimeStaffLink,
  TimeSyncError,
  TimeSyncResult,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

/** Half-open instant range [from, to) in UTC ISO format. */
export interface TimeRange {
  from: string;
  to: string;
}

export interface TimeScope {
  tenantId: string;
  workspaceId: string;
}

/** Workspace sync state for the Clockify source, including the single-sync lease. */
export interface TimeSourceState {
  lastAttemptAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastError: TimeSyncError | null;
  partial: boolean;
  windowFrom: string | null;
  windowTo: string | null;
  lastResult: TimeSyncResult | null;
  lease: { syncId: string; startedAt: string } | null;
}

export interface TimeReplay {
  fingerprint: string;
  result: unknown;
}

export interface TimeRepositoryPort {
  /** Run work in one transaction holding the workspace's Time writer lock. */
  transaction<T>(scope: TimeScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;
  /**
   * Records whose latest source start lies in [from, to). Bounded reads: callers pass the
   * month or sync window plus a margin, never "all time".
   */
  recordsForStaffBetween(
    scope: TimeScope,
    staffId: string,
    range: TimeRange,
    tx?: TransactionContext
  ): Promise<TimeRecord[]>;
  recordsForProviderUserBetween(
    scope: TimeScope,
    providerUserId: string,
    range: TimeRange,
    tx?: TransactionContext
  ): Promise<TimeRecord[]>;
  recordsBetween(
    scope: TimeScope,
    range: TimeRange,
    tx?: TransactionContext
  ): Promise<TimeRecord[]>;
  recordsByIds(
    scope: TimeScope,
    ids: readonly string[],
    tx?: TransactionContext
  ): Promise<TimeRecord[]>;
  saveRecord(scope: TimeScope, record: TimeRecord, tx: TransactionContext): Promise<void>;
  correctionsForStaff(
    scope: TimeScope,
    staffId: string,
    tx?: TransactionContext
  ): Promise<TimeCorrection[]>;
  correctionsByStatus(
    scope: TimeScope,
    status: TimeCorrection["status"],
    tx?: TransactionContext
  ): Promise<TimeCorrection[]>;
  correction(scope: TimeScope, id: string, tx?: TransactionContext): Promise<TimeCorrection | null>;
  saveCorrection(
    scope: TimeScope,
    correction: TimeCorrection,
    tx: TransactionContext
  ): Promise<void>;
  links(scope: TimeScope, tx?: TransactionContext): Promise<TimeStaffLink[]>;
  saveLink(scope: TimeScope, link: TimeStaffLink, tx: TransactionContext): Promise<void>;
  deleteLink(scope: TimeScope, staffId: string, tx: TransactionContext): Promise<void>;
  sourceState(scope: TimeScope, tx?: TransactionContext): Promise<TimeSourceState>;
  saveSourceState(scope: TimeScope, state: TimeSourceState, tx: TransactionContext): Promise<void>;
  replay(scope: TimeScope, key: string, tx: TransactionContext): Promise<TimeReplay | null>;
  saveReplay(
    scope: TimeScope,
    key: string,
    replay: TimeReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export const TIME_REPOSITORY = Symbol("TIME_REPOSITORY");
