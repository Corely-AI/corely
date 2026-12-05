import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  TimeExportBatchSchema,
  TimePeriodSchema,
  TimePeriodSnapshotSchema,
  type TimeExportBatch,
  type TimePeriod,
  type TimePeriodSnapshot,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { TimePeriodRepositoryPort } from "../application/ports/time-period-repository.port";
import type { TimeScope } from "../application/ports/time-repository.port";
import { periodKey } from "../domain/time-period";

// ext.kv layout (moduleId "time", scope "workspace:<workspaceId>:<bucket>"), TIME-03 buckets:
//   periods    key <staffId>:<month>              TimePeriod (state, version, history)
//   snapshots  key <staffId>:<month>:v<version>   TimePeriodSnapshot (immutable)
//   exports    key <batchId>                      TimeExportBatch (immutable)
const MAX_VALUE_BYTES = 1024 * 1024;
const keyFor = (scope: TimeScope, bucket: string, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: "time",
  scope: `workspace:${scope.workspaceId}:${bucket}`,
  key,
});

@Injectable()
export class ExtTimePeriodRepositoryAdapter implements TimePeriodRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  async period(scope: TimeScope, staffId: string, month: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "periods", periodKey(staffId, month)), tx);
    return row ? parsePeriod(row.value) : null;
  }

  async periodsForMonth(scope: TimeScope, month: string, tx?: TransactionContext) {
    return (await this.byPath(scope, "periods", "month", month, tx)).map(parsePeriod);
  }

  async periodsForStaff(scope: TimeScope, staffId: string, tx?: TransactionContext) {
    return (await this.byPath(scope, "periods", "staffId", staffId, tx)).map(parsePeriod);
  }

  async savePeriod(scope: TimeScope, period: TimePeriod, tx: TransactionContext) {
    await this.kv.set(
      {
        ...keyFor(scope, "periods", periodKey(period.staffId, period.month)),
        value: TimePeriodSchema.parse(period),
      },
      tx
    );
  }

  async snapshot(scope: TimeScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "snapshots", id), tx);
    return row ? (TimePeriodSnapshotSchema.parse(row.value) as TimePeriodSnapshot) : null;
  }

  async createSnapshot(scope: TimeScope, snapshot: TimePeriodSnapshot, tx: TransactionContext) {
    await this.create(
      scope,
      "snapshots",
      snapshot.id,
      TimePeriodSnapshotSchema.parse(snapshot),
      tx
    );
  }

  async exportsForMonth(scope: TimeScope, month: string, tx?: TransactionContext) {
    return (await this.byPath(scope, "exports", "month", month, tx)).map(parseBatch);
  }

  async exportBatch(scope: TimeScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "exports", id), tx);
    return row ? parseBatch(row.value) : null;
  }

  async createExport(scope: TimeScope, batch: TimeExportBatch, tx: TransactionContext) {
    await this.create(scope, "exports", batch.id, TimeExportBatchSchema.parse(batch), tx);
  }

  /** Insert-only write: the unique (tenant, module, scope, key) index rejects overwrites. */
  private async create(
    scope: TimeScope,
    bucket: string,
    key: string,
    value: object,
    tx: TransactionContext
  ) {
    if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_VALUE_BYTES) {
      throw new Error(`Time ${bucket} value exceeds the extension storage limit`);
    }
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: { ...keyFor(scope, bucket, key), value },
    });
  }

  private async byPath(
    scope: TimeScope,
    bucket: string,
    path: string,
    value: string,
    tx?: TransactionContext
  ) {
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, bucket, "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope, value: { path: [path], equals: value } },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => row.value);
  }
}

const parsePeriod = (value: unknown) => TimePeriodSchema.parse(value) as TimePeriod;
const parseBatch = (value: unknown) => TimeExportBatchSchema.parse(value) as TimeExportBatch;
