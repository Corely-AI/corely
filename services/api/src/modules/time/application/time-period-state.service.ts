import { Inject, Injectable } from "@nestjs/common";
import type {
  TimeCorrection,
  TimeEvent,
  TimePeriod,
  TimePeriodReopenReason,
  TimePeriodSnapshot,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
} from "@corely/kernel";
import { hasAttributionChange, hasExportDelta, latestExport } from "../domain/time-export";
import {
  affectedMonths,
  evaluatePeriod,
  hasNewReviewFindings,
  reopenIfChanged,
  snapshotId,
} from "../domain/time-period";
import { localDateOf } from "../domain/time-zone";
import {
  deriveEffectiveRecords,
  evaluateRecords,
  evaluationWindow,
  manualRecordId,
} from "../domain/working-time";
import { TimeAccessService } from "./time-access.service";
import { staffWindowRecords } from "./time-month-records";
import {
  TIME_REPOSITORY,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
import {
  TIME_PERIOD_REPOSITORY,
  type TimePeriodRepositoryPort,
} from "./ports/time-period-repository.port";

/** Audit/outbox metadata shared by every period transition. Never contains return notes. */
export function periodMetadata(period: TimePeriod) {
  return {
    workspaceId: period.workspaceId,
    staffId: period.staffId,
    month: period.month,
    status: period.status,
    periodVersion: period.version,
    approvalVersion: period.latestApprovalVersion || null,
  };
}

/**
 * Shared period evaluation. It reuses TIME-02's effective-record derivation and flag/total
 * evaluation, so periods, snapshots and the month views always agree.
 */
@Injectable()
export class TimePeriodStateService {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_PERIOD_REPOSITORY) private readonly periods: TimePeriodRepositoryPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /**
   * Evaluate exactly one month with the same bounded reads as the month views: records starting
   * in the month plus the evaluation margin, and records that corrections move into it. Callers
   * evaluating several months of one staff member pass the corrections and zone they loaded.
   */
  async evaluateMonth(
    scope: TimeScope,
    staffId: string,
    month: string,
    tx?: TransactionContext,
    loaded?: { corrections: TimeCorrection[]; timeZone: string }
  ) {
    const [corrections, timeZone] = loaded
      ? [loaded.corrections, loaded.timeZone]
      : await Promise.all([
          this.repo.correctionsForStaff(scope, staffId, tx),
          this.access.timeZone(scope),
        ]);
    const window = evaluationWindow(month, timeZone);
    const records = await staffWindowRecords(this.repo, scope, staffId, window, corrections, tx);
    const effective = deriveEffectiveRecords(records, corrections);
    const views = evaluateRecords(effective, timeZone);
    return {
      timeZone,
      evaluation: evaluatePeriod({ staffId, month, timeZone, effective, views, corrections }),
    };
  }

  /**
   * The batch that covers a period's latest approval: the batch that exported it, or the last
   * batch of an earlier approval whose per-day totals equal it (nothing new to export).
   */
  async exportCoverage(
    scope: TimeScope,
    snapshot: TimePeriodSnapshot,
    tx?: TransactionContext
  ): Promise<string | null> {
    const previousExport = latestExport(
      await this.periods.exportHeaders(scope, snapshot.month, tx),
      snapshot.staffId
    );
    if (!previousExport) {
      return null;
    }
    if (previousExport.offset) {
      return hasExportDelta(snapshot, null) ? null : previousExport.batchId;
    }
    if (previousExport.snapshotId === snapshot.id) {
      return previousExport.batchId;
    }
    const previous = await this.periods.snapshot(scope, previousExport.snapshotId, tx);
    return previous &&
      !hasExportDelta(snapshot, previous) &&
      !hasAttributionChange(snapshot, previous)
      ? previousExport.batchId
      : null;
  }

  private needsZoneReconciliation(
    snapshot: TimePeriodSnapshot,
    timeZone: string,
    exported: boolean
  ): boolean {
    return (
      snapshot.content.timeZone !== timeZone &&
      (!exported ||
        snapshot.content.records.some(
          (record) =>
            record.countedSeconds > 0 &&
            !localDateOf(record.startAt, timeZone).startsWith(snapshot.month)
        ))
    );
  }

  /**
   * The zone is a tenant setting read from outside Time. Reconcile stale approvals that require
   * a new review when they are read, without requiring a source or correction write.
   */
  async reconcileZone(scope: TimeScope, periods: TimePeriod[], timeZone: string) {
    const approved = periods.filter((period) => period.status === "approved");
    const approvalId = (period: TimePeriod) =>
      snapshotId(period.staffId, period.month, period.latestApprovalVersion);
    const exported = await this.periods.exportedBatchIds(scope, approved.map(approvalId));
    const mismatched: TimePeriod[] = [];
    for (const period of approved) {
      const id = approvalId(period);
      const snapshot = await this.periods.snapshot(scope, id);
      if (snapshot && this.needsZoneReconciliation(snapshot, timeZone, exported.has(id))) {
        mismatched.push(period);
      }
    }
    if (mismatched.length === 0) {
      return periods;
    }
    const refreshed = await this.repo.transaction(scope, async (tx) => {
      const currentZone = await this.access.timeZone(scope);
      const result = new Map<string, TimePeriod>();
      for (const candidate of mismatched) {
        const period = await this.periods.period(scope, candidate.staffId, candidate.month, tx);
        if (!period) {
          continue;
        }
        let next = period;
        if (period.status === "approved") {
          const id = approvalId(period);
          const snapshot = await this.periods.snapshot(scope, id, tx);
          const covered = await this.periods.exportedBatchIds(scope, [id], tx);
          if (snapshot && this.needsZoneReconciliation(snapshot, currentZone, covered.has(id))) {
            next =
              reopenIfChanged(
                period,
                { hash: snapshot.snapshotHash, timeZone: snapshot.content.timeZone },
                { hash: snapshot.snapshotHash, timeZone: currentZone },
                "timeZoneChanged",
                { actorUserId: null, now: this.clock.now().toISOString() }
              ) ?? period;
            if (next !== period) {
              await this.persistReopening(scope, next, id, "timeZoneChanged", { userId: null }, tx);
            }
          }
        }
        result.set(candidate.id, next);
      }
      return result;
    });
    return periods.map((period) => refreshed.get(period.id) ?? period);
  }

  /**
   * After an approved correction or a provider sync, reopen approved periods whose content no
   * longer matches their latest approval snapshot or gained review findings. Only the months a
   * change can affect are evaluated (see `affectedMonths`): the changed records' old and new starts and the starts of
   * approved corrections on those records. Corrections and the zone are loaded once per staff
   * member. Runs in the caller's transaction (workspace lock held). Returns the reopened periods.
   */
  async reopenChanged(
    scope: TimeScope,
    changes: PeriodChange[],
    reason: TimePeriodReopenReason,
    actor: { userId: string | null; correlationId?: string },
    tx: TransactionContext
  ): Promise<TimePeriod[]> {
    const reopened: TimePeriod[] = [];
    if (changes.length === 0) {
      return reopened;
    }
    const timeZone = await this.access.timeZone(scope);
    const byStaff = new Map<string, { recordIds: Set<string>; instants: string[] }>();
    for (const change of changes) {
      const entry = byStaff.get(change.staffId) ?? { recordIds: new Set(), instants: [] };
      change.recordIds.forEach((id) => entry.recordIds.add(id));
      entry.instants.push(...change.instants);
      byStaff.set(change.staffId, entry);
    }
    for (const [staffId, change] of [...byStaff].sort(([a], [b]) => a.localeCompare(b))) {
      const corrections = await this.repo.correctionsForStaff(scope, staffId, tx);
      const instants = [
        ...change.instants,
        ...corrections
          .filter(
            (item) =>
              item.status === "approved" &&
              (change.recordIds.has(item.recordId ?? "") ||
                change.recordIds.has(manualRecordId(item.id)))
          )
          .flatMap((item) => [item.original?.startAt, item.proposed?.startAt])
          .filter((value): value is string => Boolean(value)),
      ];
      for (const month of affectedMonths(instants, timeZone)) {
        const period = await this.periods.period(scope, staffId, month, tx);
        if (period?.status !== "approved") {
          continue;
        }
        const id = snapshotId(staffId, month, period.latestApprovalVersion);
        const snapshot = await this.periods.snapshot(scope, id, tx);
        const { evaluation } = await this.evaluateMonth(scope, staffId, month, tx, {
          corrections,
          timeZone,
        });
        const next = reopenIfChanged(
          period,
          {
            hash: snapshot?.snapshotHash ?? "",
            timeZone: snapshot?.content.timeZone ?? timeZone,
          },
          {
            hash: evaluation.contentHash,
            timeZone,
            needsReview: snapshot ? hasNewReviewFindings(evaluation, snapshot) : true,
          },
          reason,
          { actorUserId: actor.userId, now: this.clock.now().toISOString() }
        );
        if (!next) {
          continue;
        }
        await this.persistReopening(scope, next, id, reason, actor, tx);
        reopened.push(next);
      }
    }
    return reopened;
  }

  private async persistReopening(
    scope: TimeScope,
    next: TimePeriod,
    snapshot: string,
    reason: TimePeriodReopenReason,
    actor: { userId: string | null; correlationId?: string },
    tx: TransactionContext
  ) {
    await this.periods.savePeriod(scope, next, tx);
    const event: TimeEvent<"time.period.reopened"> = {
      eventType: "time.period.reopened",
      payload: {
        ...periodMetadata(next),
        reasonCode: next.history.at(-1)?.reasonCode ?? reason,
        snapshotId: snapshot,
      },
    };
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: actor.userId ?? "system",
        action: event.eventType,
        entityType: "TimePeriod",
        entityId: next.id,
        metadata: event.payload,
      },
      tx
    );
    await this.outbox.enqueue(
      { ...event, tenantId: scope.tenantId, correlationId: actor.correlationId },
      tx
    );
  }
}

/** Records whose stored or effective value changed, with the instants that locate them. */
export interface PeriodChange {
  staffId: string;
  recordIds: string[];
  /** Old and new starts of the changed records (any order, duplicates allowed). */
  instants: string[];
}
