import { Inject, Injectable } from "@nestjs/common";
import type { TimePeriod, TimePeriodReopenReason } from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
} from "@corely/kernel";
import { evaluatePeriod, reopenIfChanged, snapshotId } from "../domain/time-period";
import { deriveEffectiveRecords, evaluateRecords, evaluationWindow } from "../domain/working-time";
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

/** Audit/outbox metadata for a period transition. Never contains return notes. */
export function periodMetadata(period: TimePeriod, extra: Record<string, unknown> = {}) {
  return {
    workspaceId: period.workspaceId,
    staffId: period.staffId,
    month: period.month,
    status: period.status,
    periodVersion: period.version,
    approvalVersion: period.latestApprovalVersion || null,
    ...extra,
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
   * in the month plus the evaluation margin, and records that corrections move into it.
   */
  async evaluateMonth(scope: TimeScope, staffId: string, month: string, tx?: TransactionContext) {
    const [corrections, timeZone] = await Promise.all([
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
   * After an approved correction or a provider sync, reopen every approved period of the given
   * staff members whose current content no longer matches the latest approval snapshot. Runs in
   * the caller's transaction (workspace lock held). Returns the reopened periods.
   */
  async reopenChanged(
    scope: TimeScope,
    staffIds: string[],
    reason: TimePeriodReopenReason,
    actor: { userId: string | null; correlationId?: string },
    tx: TransactionContext
  ): Promise<TimePeriod[]> {
    const reopened: TimePeriod[] = [];
    for (const staffId of [...new Set(staffIds)].sort()) {
      const approved = (await this.periods.periodsForStaff(scope, staffId, tx)).filter(
        (period) => period.status === "approved"
      );
      if (approved.length === 0) {
        continue;
      }
      for (const period of approved) {
        const { evaluation } = await this.evaluateMonth(scope, staffId, period.month, tx);
        const id = snapshotId(staffId, period.month, period.latestApprovalVersion);
        const snapshot = await this.periods.snapshot(scope, id, tx);
        const next = reopenIfChanged(
          period,
          snapshot?.snapshotHash ?? "",
          evaluation.contentHash,
          reason,
          { actorUserId: actor.userId, now: this.clock.now().toISOString() }
        );
        if (!next) {
          continue;
        }
        await this.periods.savePeriod(scope, next, tx);
        const metadata = periodMetadata(next, { reasonCode: reason, snapshotId: id });
        await this.audit.log(
          {
            tenantId: scope.tenantId,
            userId: actor.userId ?? "system",
            action: "time.period.reopened",
            entityType: "TimePeriod",
            entityId: next.id,
            metadata,
          },
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId: scope.tenantId,
            eventType: "time.period.reopened",
            payload: metadata,
            correlationId: actor.correlationId,
          },
          tx
        );
        reopened.push(next);
      }
    }
    return reopened;
  }
}
