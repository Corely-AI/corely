import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CreateTimeExportSchema,
  TIME_EXPORT_MAX_PERIODS,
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
  exportedSnapshotIds,
  hasAttributionChange,
  hasExportDelta,
  previousExport,
  readySnapshotIds,
  withoutExportedTime,
  type ExportItem,
} from "../domain/time-export";
import { hasNewReviewFindings, snapshotId } from "../domain/time-period";
import { monthOf } from "../domain/time-zone";
import { TimeAccessService } from "./time-access.service";
import { TimePeriodStateService } from "./time-period-state.service";
import {
  canExport,
  planReconciliation,
  outstandingExports,
  type Candidate,
  type ExportPlan,
} from "./time-export-reconciliation";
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
    const plans = await this.plans(auth.scope, periods, batches, month, timeZone);
    const ready = plans
      .filter(({ candidate, blockedByMonths }) => canExport(candidate) && !blockedByMonths.length)
      .map(({ candidate: { snapshot, previous, attributionOnly }, companions }) => ({
        ...(attributionOnly ? { attributionOnly } : {}),
        ...(companions.length
          ? {
              reconciliation: companions.map(({ snapshot }) => ({
                snapshotId: snapshot.id,
                month: snapshot.month,
              })),
            }
          : {}),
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
    const unchanged = plans
      .filter(
        ({ candidate, blockedByMonths }) =>
          !canExport(candidate) && candidate.previous && !blockedByMonths.length
      )
      .map(({ candidate: { snapshot, previous } }) => ({
        staffId: snapshot.staffId,
        staffName: names.get(snapshot.staffId) ?? "",
        snapshotId: snapshot.id,
        approvalVersion: snapshot.approvalVersion,
        exportedBatchId: previous?.export.batchId ?? "",
      }));
    const exported = exportedSnapshotIds(batches);
    const covered = new Set([
      ...ready.map((item) => item.staffId),
      ...unchanged.map((item) => item.staffId),
      ...periods
        .filter(
          (period) =>
            period.status === "approved" &&
            exported.has(snapshotId(period.staffId, period.month, period.latestApprovalVersion))
        )
        .map((period) => period.staffId),
    ]);
    const blocked = new Map(
      plans.map(({ candidate, blockedByMonths, canOffset }) => [
        candidate.snapshot.staffId,
        {
          blockedByMonths,
          ...(canOffset && candidate.previous
            ? {
                offset: {
                  snapshotId: candidate.snapshot.id,
                  previousBatchId: candidate.previous.export.batchId,
                },
              }
            : {}),
        },
      ])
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
          (member) => !covered.has(member.id) && (!member.archivedAt || stored.has(member.id))
        )
        .map((member) => ({
          staffId: member.id,
          staffName: member.displayName,
          status: stored.get(member.id) ?? ("open" as const),
          ...blocked.get(member.id),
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
    const requested = [...new Set(input.snapshotIds)];
    const requestedCompanions = [...new Set(input.reconciliationSnapshotIds ?? [])].sort();
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "export.create",
      {
        month: input.month,
        snapshotIds: [...requested].sort(),
        ...(requestedCompanions.length ? { reconciliationSnapshotIds: requestedCompanions } : {}),
        ...(input.offsetBatchId ? { offsetBatchId: input.offsetBatchId } : {}),
      },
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
      const timeZone = await this.access.timeZone(auth.scope);
      const plans = await this.plans(
        auth.scope,
        periods,
        batches,
        input.month,
        timeZone,
        tx,
        new Set(requested)
      );
      if (input.offsetBatchId) {
        const [plan] = plans;
        const previous = plan?.candidate.previous;
        if (
          requested.length !== 1 ||
          requestedCompanions.length ||
          !plan?.canOffset ||
          !previous ||
          previous.export.batchId !== input.offsetBatchId
        ) {
          throw new ConflictException({
            message: "The offset is no longer available",
            code: "Time:ExportNotReady",
          });
        }
        const offset = buildExportBatch({
          id: randomUUID(),
          workspaceId: auth.scope.workspaceId,
          month: input.month,
          sequence: this.nextSequence(batches),
          timeZone: previous.snapshot.content.timeZone,
          createdBy: auth.userId,
          createdAt: this.clock.now().toISOString(),
          items: [
            {
              snapshot: withoutExportedTime(previous.snapshot),
              previous,
              staffName:
                staff.find((member) => member.id === previous.snapshot.staffId)?.displayName ?? "",
            },
          ],
        });
        offset.offset = true;
        await this.persistBatch(auth.scope, offset, auth.userId, ctx.correlationId, tx);
        await this.repo.saveReplay(
          auth.scope,
          commandKey,
          { fingerprint, result: { batchId: offset.id } },
          tx
        );
        return offset;
      }
      const ready = new Set(
        plans
          .filter(
            ({ candidate, blockedByMonths }) => canExport(candidate) && !blockedByMonths.length
          )
          .map(({ candidate }) => candidate.snapshot.id)
      );
      const companions = new Map(
        plans.flatMap(({ companions }) =>
          companions
            .filter(({ snapshot }) => !ready.has(snapshot.id))
            .map((candidate) => [candidate.snapshot.id, candidate] as const)
        )
      );
      const notReady = requested.filter((id) => !ready.has(id));
      if (
        notReady.length ||
        requested.length + companions.size > TIME_EXPORT_MAX_PERIODS ||
        JSON.stringify([...companions.keys()].sort()) !== JSON.stringify(requestedCompanions)
      ) {
        throw new ConflictException({
          message:
            "Some periods are no longer ready to export or the reconciliation selection changed",
          code: "Time:ExportNotReady",
          details: { notReady },
        });
      }
      const names = new Map(staff.map((member) => [member.id, member.displayName]));
      const byMonth = new Map<string, ExportItem[]>();
      for (const { snapshot, previous } of [
        ...plans.map(({ candidate }) => candidate),
        ...companions.values(),
      ]) {
        const items = byMonth.get(snapshot.month) ?? [];
        items.push({ snapshot, staffName: names.get(snapshot.staffId) ?? "", previous });
        byMonth.set(snapshot.month, items);
      }
      const createdAt = this.clock.now().toISOString();
      const created = new Map<string, TimeExportBatch>();
      for (const [month, items] of byMonth) {
        const earlier =
          month === input.month
            ? batches
            : await this.periods.exportsForMonth(auth.scope, month, tx);
        created.set(
          month,
          buildExportBatch({
            id: randomUUID(),
            workspaceId: auth.scope.workspaceId,
            month,
            sequence: this.nextSequence(earlier),
            timeZone,
            createdBy: auth.userId,
            createdAt,
            items,
          })
        );
      }
      for (const entry of created.values()) {
        if (created.size > 1) {
          entry.relatedBatches = [...created.values()]
            .filter(({ id }) => id !== entry.id)
            .map(({ id, month, sequence }) => ({ id, month, sequence }));
        }
        await this.persistBatch(auth.scope, entry, auth.userId, ctx.correlationId, tx);
      }
      const batch = created.get(input.month)!;
      await this.repo.saveReplay(
        auth.scope,
        commandKey,
        { fingerprint, result: { batchId: batch.id } },
        tx
      );
      return batch;
    });
  }

  private nextSequence(batches: TimeExportBatch[]) {
    return Math.max(0, ...batches.map((item) => item.sequence)) + 1;
  }

  private async persistBatch(
    scope: TimeScope,
    batch: TimeExportBatch,
    userId: string,
    correlationId: string | undefined,
    tx: TransactionContext
  ) {
    await this.periods.createExport(scope, batch, tx);
    const metadata = {
      workspaceId: batch.workspaceId,
      batchId: batch.id,
      month: batch.month,
      schemaVersion: batch.schemaVersion,
      ...(batch.offset ? { offset: true } : {}),
      snapshotIds: batch.periods.map((period) => period.snapshotId),
      ...batch.totals,
    };
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: "time.export.created",
        entityType: "TimeExportBatch",
        entityId: batch.id,
        metadata,
      },
      tx
    );
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: "time.export.created",
        payload: metadata,
        correlationId,
      },
      tx
    );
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

  private async plans(
    scope: TimeScope,
    periods: TimePeriod[],
    batches: TimeExportBatch[],
    month: string,
    timeZone: string,
    tx?: TransactionContext,
    requested?: ReadonlySet<string>
  ): Promise<ExportPlan[]> {
    const batchesByMonth = new Map([[month, batches]]);
    const getBatches = async (target: string) => {
      const loaded =
        batchesByMonth.get(target) ?? (await this.periods.exportsForMonth(scope, target, tx));
      batchesByMonth.set(target, loaded);
      return loaded;
    };
    const getCandidate = async (id: string, earlier: TimeExportBatch[]) => {
      const snapshot = await this.periods.snapshot(scope, id, tx);
      if (!snapshot || snapshot.content.timeZone !== timeZone) {
        return null;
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
        return null;
      }
      const found = previousExport(earlier, snapshot.staffId);
      const paid = found ? await this.requireSnapshot(scope, found.snapshotId, tx) : null;
      const previous =
        found && paid
          ? { export: found, snapshot: found.offset ? withoutExportedTime(paid) : paid }
          : null;
      const delta = hasExportDelta(snapshot, previous?.snapshot ?? null);
      return {
        snapshot,
        previous,
        delta,
        attributionOnly: !delta && hasAttributionChange(snapshot, previous?.snapshot ?? null),
      };
    };
    const result: ExportPlan[] = [];
    let dependencies: Awaited<ReturnType<typeof outstandingExports>> | undefined;
    for (const id of readySnapshotIds(periods, batches).filter(
      (id) => !requested || requested.has(id)
    )) {
      const candidate = await getCandidate(id, batches);
      if (!candidate) {
        continue;
      }
      dependencies ??= await outstandingExports(
        this.periods,
        scope,
        timeZone,
        (snapshotId) => this.requireSnapshot(scope, snapshotId, tx),
        tx
      );
      result.push(
        await planReconciliation(
          candidate,
          async ({ staffId, month: target }) => {
            const earlier = await getBatches(target);
            const period = await this.periods.period(scope, staffId, target, tx);
            const [id] = readySnapshotIds(period ? [period] : [], earlier);
            return id ? getCandidate(id, earlier) : null;
          },
          async (snapshot) => dependencies!(snapshot)
        )
      );
    }
    return result;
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
