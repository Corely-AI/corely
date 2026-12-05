import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CreateTimeExportSchema,
  TimeMonthQuerySchema,
  type TimeExportBatch,
  type TimeExportOverview,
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
  previousExport,
  readySnapshotIds,
  type ExportItem,
} from "../domain/time-export";
import { monthOf } from "../domain/time-zone";
import { TimeAccessService } from "./time-access.service";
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
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async overview(query: unknown, ctx: UseCaseContext): Promise<TimeExportOverview> {
    const auth = await this.access.authorize(ctx, [PP.export]);
    const { month: requested } = TimeMonthQuerySchema.parse(query ?? {});
    const timeZone = await this.access.timeZone(auth.scope);
    const month = requested ?? monthOf(this.clock.now().getTime(), timeZone);
    const [periods, batches, staff] = await Promise.all([
      this.periods.periodsForMonth(auth.scope, month),
      this.periods.exportsForMonth(auth.scope, month),
      this.access.listStaff(auth.scope),
    ]);
    const names = new Map(staff.map((member) => [member.id, member.displayName]));
    const ready = [];
    for (const id of readySnapshotIds(periods, batches)) {
      const snapshot = await this.periods.snapshot(auth.scope, id);
      if (!snapshot) {
        continue;
      }
      const previous = previousExport(batches, snapshot.staffId);
      ready.push({
        staffId: snapshot.staffId,
        staffName: names.get(snapshot.staffId) ?? "",
        snapshotId: snapshot.id,
        snapshotHash: snapshot.snapshotHash,
        approvalVersion: snapshot.approvalVersion,
        approvedAt: snapshot.approvedAt,
        kind: previous ? ("adjustment" as const) : ("period" as const),
        previousBatchId: previous?.batchId ?? null,
        workedSeconds: snapshot.content.workedSeconds,
        breakSeconds: snapshot.content.breakSeconds,
      });
    }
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
      const ready = new Set(readySnapshotIds(periods, batches));
      const requested = [...new Set(input.snapshotIds)];
      const notReady = requested.filter((id) => !ready.has(id));
      if (notReady.length > 0) {
        throw new ConflictException({
          message: "Some periods are no longer ready to export",
          code: "Time:ExportNotReady",
          details: { notReady },
        });
      }
      const names = new Map(staff.map((member) => [member.id, member.displayName]));
      const items: ExportItem[] = [];
      for (const id of requested) {
        const snapshot = await this.requireSnapshot(auth.scope, id, tx);
        const previous = previousExport(batches, snapshot.staffId);
        items.push({
          snapshot,
          staffName: names.get(snapshot.staffId) ?? "",
          previous: previous
            ? {
                export: previous,
                snapshot: await this.requireSnapshot(auth.scope, previous.snapshotId, tx),
              }
            : null,
        });
      }
      const batch = buildExportBatch({
        id: randomUUID(),
        workspaceId: auth.scope.workspaceId,
        month: input.month,
        sequence: Math.max(0, ...batches.map((item) => item.sequence)) + 1,
        timeZone: await this.access.timeZone(auth.scope),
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

  private async requireSnapshot(
    scope: TimeScope,
    id: string,
    tx: TransactionContext
  ): Promise<TimePeriodSnapshot> {
    const snapshot = await this.periods.snapshot(scope, id, tx);
    if (!snapshot) {
      throw new ConflictException("Approval snapshot is missing");
    }
    return snapshot;
  }
}
