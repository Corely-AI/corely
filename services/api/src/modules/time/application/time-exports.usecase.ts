import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CreateTimeExportSchema,
  TimeMonthQuerySchema,
  type TimeExportBatch,
  type TimeExportOverview,
  type TimePeriod,
  type TimePeriodSnapshot,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { exportFileName, renderExportCsv } from "../domain/time-export-csv";
import {
  buildExportBatch,
  hasExportDelta,
  previousExport,
  readySnapshotIds,
  type ExportItem,
} from "../domain/time-export";
import { hasNewReviewFindings } from "../domain/time-period";
import { addMonths, monthOf } from "../domain/time-zone";
import { TimeAccessService } from "./time-access.service";
import { TimePeriodStateService } from "./time-period-state.service";
import { TIME_PERIOD_PERMISSIONS as PP } from "./time-period-access";
import {
  TIME_REPOSITORY,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
import {
  TIME_PERIOD_REPOSITORY,
  type TimePeriodRepositoryPort,
} from "./ports/time-period-repository.port";

type Candidate = {
  snapshot: TimePeriodSnapshot;
  previous: ExportItem["previous"];
  delta: boolean;
};

const batchIdOf = (value: unknown) =>
  typeof value === "object" && value !== null && "batchId" in value
    ? String((value as { batchId: unknown }).batchId)
    : null;

/**
 * Export approved periods as immutable batches. A snapshot belongs to at most one batch: the
 * check runs inside the workspace-locked transaction, so retries and concurrent requests never
 * count a period twice. Re-approved periods produce adjustment lines against earlier batches.
 */
@Injectable()
export class TimeExportsUseCase {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_PERIOD_REPOSITORY) private readonly periods: TimePeriodRepositoryPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly state: TimePeriodStateService
  ) {}

  async overview(query: unknown, ctx: UseCaseContext): Promise<TimeExportOverview> {
    const auth = await this.access.authorize(ctx, [PP.export]);
    const { month: requested } = TimeMonthQuerySchema.parse(query ?? {});
    const timeZone = await this.access.timeZone(auth.scope);
    const month = requested ?? monthOf(this.clock.now().getTime(), timeZone);
    const [storedPeriods, batches, staff] = await Promise.all([
      this.periods.periodsForMonth(auth.scope, month),
      this.periods.exportsForMonth(auth.scope, month),
      this.access.listStaff(auth.scope),
    ]);
    const names = new Map(staff.map((member) => [member.id, member.displayName]));
    const periods = await this.state.reconcileZone(auth.scope, storedPeriods, timeZone);
    const candidates = await this.candidates(auth.scope, periods, batches, { timeZone });
    const ready = candidates
      .filter((item) => item.delta)
      .map(({ snapshot, previous }) => ({
        staffId: snapshot.staffId,
        staffName: names.get(snapshot.staffId) ?? "",
        snapshotId: snapshot.id,
        snapshotHash: snapshot.snapshotHash,
        approvalVersion: snapshot.approvalVersion,
        approvedAt: snapshot.approvedAt,
        kind: previous ? ("adjustment" as const) : ("period" as const),
        previousBatchId: previous?.export.batchId ?? null,
        workedSeconds: snapshot.content.workedSeconds,
        breakSeconds: snapshot.content.breakSeconds,
      }));
    const unchanged = candidates
      .filter((item) => !item.delta && item.previous)
      .map(({ snapshot, previous }) => ({
        staffId: snapshot.staffId,
        staffName: names.get(snapshot.staffId) ?? "",
        snapshotId: snapshot.id,
        approvalVersion: snapshot.approvalVersion,
        exportedBatchId: previous?.export.batchId ?? "",
      }));
    const approved = new Set(
      periods.filter((period) => period.status === "approved").map((period) => period.staffId)
    );
    const stored = new Map(periods.map((period) => [period.staffId, period.status]));
    return {
      month,
      timeZone,
      ready: ready.sort(
        (a, b) => a.staffName.localeCompare(b.staffName) || a.staffId.localeCompare(b.staffId)
      ),
      unchanged: unchanged.sort(
        (a, b) => a.staffName.localeCompare(b.staffName) || a.staffId.localeCompare(b.staffId)
      ),
      notReady: staff
        .filter(
          (member) => !approved.has(member.id) && (!member.archivedAt || stored.has(member.id))
        )
        .map((member) => ({
          staffId: member.id,
          staffName: member.displayName,
          status: stored.get(member.id) ?? ("open" as const),
        }))
        .sort(
          (a, b) => a.staffName.localeCompare(b.staffName) || a.staffId.localeCompare(b.staffId)
        ),
      batches: batches.sort((a, b) => b.sequence - a.sequence),
      evaluatedAt: this.clock.now().toISOString(),
    };
  }

  async create(
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<TimeExportBatch> {
    const initial = await this.access.authorize(ctx, [PP.export]);
    const input = CreateTimeExportSchema.parse(body);
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "export.create",
      { month: input.month, snapshotIds: [...new Set(input.snapshotIds)].sort() },
      key,
      initial.userId
    );
    return this.repo.transaction(initial.scope, async (tx) => {
      const auth = await this.access.authorize(ctx, [PP.export], tx);
      const replay = await this.repo.replay(auth.scope, commandKey, tx);
      if (replay) {
        const batchId = batchIdOf(replay.result);
        if (replay.fingerprint !== fingerprint || !batchId) {
          throw new ConflictException("Idempotency key already used");
        }
        const batch = await this.periods.exportBatch(auth.scope, batchId, tx);
        if (!batch) {
          throw new NotFoundException("Export batch not found");
        }
        return batch;
      }
      const [periods, batches, staff] = await Promise.all([
        this.periods.periodsForMonth(auth.scope, input.month, tx),
        this.periods.exportsForMonth(auth.scope, input.month, tx),
        this.access.listStaff(auth.scope, tx),
      ]);
      const requested = [...new Set(input.snapshotIds)];
      const timeZone = await this.access.timeZone(auth.scope);
      const candidates = await this.candidates(auth.scope, periods, batches, {
        timeZone,
        requested: new Set(requested),
        tx,
      });
      const ready = new Map(
        candidates.filter((item) => item.delta).map((item) => [item.snapshot.id, item])
      );
      const notReady = requested.filter((id) => !ready.has(id));
      if (notReady.length > 0) {
        throw new ConflictException({
          message: "Some periods are no longer ready to export",
          code: "Time:ExportNotReady",
          details: { notReady },
        });
      }
      const names = new Map(staff.map((member) => [member.id, member.displayName]));
      const items: ExportItem[] = requested.map((id) => {
        const { snapshot, previous } = ready.get(id) as Candidate;
        return { snapshot, staffName: names.get(snapshot.staffId) ?? "", previous };
      });
      // Lines carry their snapshot's zone; one batch never mixes zones, so its totals and the
      // batch time zone always describe the same local days.
      const zones = [...new Set(items.map((item) => item.snapshot.content.timeZone))];
      if (zones.length > 1) {
        throw new ConflictException({
          message: "Selected periods were approved in different time zones; export them separately",
          code: "Time:ExportMixedTimeZones",
          details: { timeZones: zones.sort() },
        });
      }
      const batch = buildExportBatch({
        id: randomUUID(),
        workspaceId: auth.scope.workspaceId,
        month: input.month,
        sequence: Math.max(0, ...batches.map((item) => item.sequence)) + 1,
        timeZone: zones[0],
        createdBy: auth.userId,
        createdAt: this.clock.now().toISOString(),
        items,
      });
      await this.periods.createExport(auth.scope, batch, tx);
      const metadata = {
        workspaceId: batch.workspaceId,
        batchId: batch.id,
        month: batch.month,
        schemaVersion: batch.schemaVersion,
        snapshotIds: batch.periods.map((period) => period.snapshotId),
        ...batch.totals,
      };
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: "time.export.created",
          entityType: "TimeExportBatch",
          entityId: batch.id,
          metadata,
        },
        tx
      );
      await this.outbox.enqueue(
        {
          tenantId: auth.scope.tenantId,
          eventType: "time.export.created",
          payload: metadata,
          correlationId: ctx.correlationId,
        },
        tx
      );
      await this.repo.saveReplay(
        auth.scope,
        commandKey,
        { fingerprint, result: { batchId: batch.id } },
        tx
      );
      return batch;
    });
  }

  /** Render the stored batch as CSV schema v1; every download is audited. */
  async download(batchId: string, ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx, [PP.export]);
    const batch = await this.periods.exportBatch(auth.scope, batchId);
    if (!batch || batch.workspaceId !== auth.scope.workspaceId) {
      throw new NotFoundException("Export batch not found");
    }
    await this.audit.log({
      tenantId: auth.scope.tenantId,
      userId: auth.userId,
      action: "time.export.downloaded",
      entityType: "TimeExportBatch",
      entityId: batch.id,
      metadata: { workspaceId: batch.workspaceId, month: batch.month, schemaVersion: 1 },
    });
    return { fileName: exportFileName(batch), csv: renderExportCsv(batch) };
  }

  /**
   * Approved periods whose latest snapshot is in no batch yet, with the earlier export they
   * adjust. `delta` is false for a re-approval whose per-day totals equal the last export: the
   * earlier batch covers it and it is never exported as an empty adjustment.
   */
  private async candidates(
    scope: TimeScope,
    periods: TimePeriod[],
    batches: TimeExportBatch[],
    {
      timeZone,
      requested,
      tx,
    }: { timeZone: string; requested?: ReadonlySet<string>; tx?: TransactionContext }
  ): Promise<Candidate[]> {
    const result: Candidate[] = [];
    const neighboringBatches = new Map<string, TimeExportBatch[]>();
    for (const id of readySnapshotIds(periods, batches)) {
      if (requested && !requested.has(id)) {
        continue;
      }
      const snapshot = await this.periods.snapshot(scope, id, tx);
      if (!snapshot || snapshot.content.timeZone !== timeZone) {
        continue;
      }
      const { evaluation } = await this.state.evaluateMonth(
        scope,
        snapshot.staffId,
        snapshot.month,
        tx
      );
      if (
        evaluation.contentHash !== snapshot.snapshotHash ||
        hasNewReviewFindings(evaluation, snapshot)
      ) {
        continue;
      }
      const found = previousExport(batches, snapshot.staffId);
      const previous = found
        ? { export: found, snapshot: await this.requireSnapshot(scope, found.snapshotId, tx) }
        : null;
      const delta = hasExportDelta(snapshot, previous?.snapshot ?? null);
      if (delta && (await this.hasUnreconciledExport(scope, snapshot, neighboringBatches, tx))) {
        continue;
      }
      result.push({ snapshot, previous, delta });
    }
    return result;
  }

  /** A time-zone change can move a record only to a neighboring month. Check the last batch
   * for that month so a delivered negative adjustment releases the destination month. */
  private async hasUnreconciledExport(
    scope: TimeScope,
    snapshot: TimePeriodSnapshot,
    neighboringBatches: Map<string, TimeExportBatch[]>,
    tx?: TransactionContext
  ): Promise<boolean> {
    const counted = new Set(
      snapshot.content.records
        .filter((record) => record.countedSeconds > 0)
        .map((record) => record.recordId)
    );
    if (counted.size === 0) {
      return false;
    }
    for (const offset of [-1, 1]) {
      const month = addMonths(snapshot.month, offset);
      let batches = neighboringBatches.get(month);
      if (!batches) {
        batches = await this.periods.exportsForMonth(scope, month, tx);
        neighboringBatches.set(month, batches);
      }
      const latest = previousExport(batches, snapshot.staffId);
      if (!latest) {
        continue;
      }
      const delivered = await this.requireSnapshot(scope, latest.snapshotId, tx);
      if (
        delivered.content.timeZone !== snapshot.content.timeZone &&
        delivered.content.records.some(
          (record) => record.countedSeconds > 0 && counted.has(record.recordId)
        )
      ) {
        return true;
      }
    }
    return false;
  }

  private async requireSnapshot(
    scope: TimeScope,
    id: string,
    tx?: TransactionContext
  ): Promise<TimePeriodSnapshot> {
    const snapshot = await this.periods.snapshot(scope, id, tx);
    if (!snapshot) {
      throw new ConflictException("Approval snapshot is missing");
    }
    return snapshot;
  }
}
