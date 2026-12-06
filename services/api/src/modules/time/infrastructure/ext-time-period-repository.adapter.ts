import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  TimeExportBatchSchema,
  TimeExportLineSchema,
  TimeMonthSchema,
  TimePeriodSchema,
  TimePeriodSnapshotSchema,
  type TimeExportBatch,
  type TimeExportLine,
  type TimePeriod,
  type TimePeriodSnapshot,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { TimePeriodRepositoryPort } from "../application/ports/time-period-repository.port";
import type { TimeScope } from "../application/ports/time-repository.port";

// ext.kv layout (moduleId "time", scope "workspace:<workspaceId>:<bucket>"), TIME-03 buckets.
// Month-scoped buckets keep every list read to one month (index prefix tenant/module/scope):
//   periods:<month>        key <staffId>             TimePeriod (state, version, capped history)
//   snapshots              key <staffId>:<month>:v<n> TimePeriodSnapshot (immutable)
//   exports:<month>        key <batchId>             batch header (lines empty) + chunk count
//   export-lines:<month>   key <batchId>:<nnnn>      chunk of batch lines (≤ CHUNK_BYTES)
//   export-index           key <batchId>             { month } for lookups by batch id
//   export-snapshots       key <snapshotId>          { batchId, month }; unique per snapshot
const MAX_VALUE_BYTES = 1024 * 1024;
/** Line chunks stay far below the 1 MiB value limit whatever the batch size. */
const CHUNK_BYTES = 256 * 1024;

const keyFor = (scope: TimeScope, bucket: string, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: "time",
  scope: `workspace:${scope.workspaceId}:${bucket}`,
  key,
});

const HeaderSchema = z.object({
  batch: TimeExportBatchSchema,
  lineChunks: z.number().int().nonnegative(),
});
const ChunkSchema = z.object({ lines: z.array(TimeExportLineSchema) });
const IndexSchema = z.object({ month: TimeMonthSchema });
const ExportedSchema = z.object({ batchId: z.string().min(1), month: TimeMonthSchema });

const chunkKey = (batchId: string, index: number) => `${batchId}:${String(index).padStart(4, "0")}`;

/** Split lines into chunks whose JSON size stays below CHUNK_BYTES. */
export function chunkLines(lines: TimeExportLine[]): TimeExportLine[][] {
  const chunks: TimeExportLine[][] = [];
  let current: TimeExportLine[] = [];
  let size = 0;
  for (const line of lines) {
    const bytes = Buffer.byteLength(JSON.stringify(line), "utf8") + 1;
    if (current.length > 0 && size + bytes > CHUNK_BYTES) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += bytes;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

@Injectable()
export class ExtTimePeriodRepositoryAdapter implements TimePeriodRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  async period(scope: TimeScope, staffId: string, month: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, `periods:${month}`, staffId), tx);
    return row ? parsePeriod(row.value) : null;
  }

  async periodsForMonth(scope: TimeScope, month: string, tx?: TransactionContext) {
    return (await this.list(scope, `periods:${month}`, tx)).map((row) => parsePeriod(row.value));
  }

  async savePeriod(scope: TimeScope, period: TimePeriod, tx: TransactionContext) {
    await this.kv.set(
      {
        ...keyFor(scope, `periods:${period.month}`, period.staffId),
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
    const [headers, chunks] = await Promise.all([
      this.list(scope, `exports:${month}`, tx),
      this.list(scope, `export-lines:${month}`, tx),
    ]);
    const lines = new Map<string, TimeExportLine[]>();
    for (const row of chunks) {
      const batchId = row.key.slice(0, row.key.lastIndexOf(":"));
      lines.set(batchId, [...(lines.get(batchId) ?? []), ...ChunkSchema.parse(row.value).lines]);
    }
    return headers.map((row) => assemble(row.value, lines.get(row.key) ?? []));
  }

  async exportBatch(scope: TimeScope, id: string, tx?: TransactionContext) {
    const index = await this.kv.get(keyFor(scope, "export-index", id), tx);
    if (!index) {
      return null;
    }
    const { month } = IndexSchema.parse(index.value);
    const header = await this.kv.get(keyFor(scope, `exports:${month}`, id), tx);
    if (!header) {
      return null;
    }
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, `export-lines:${month}`, "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope, key: { startsWith: `${id}:` } },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return assemble(
      header.value,
      rows.flatMap((row) => ChunkSchema.parse(row.value).lines)
    );
  }

  async exportedBatchIds(
    scope: TimeScope,
    snapshotIds: readonly string[],
    tx?: TransactionContext
  ) {
    if (snapshotIds.length === 0) {
      return new Map<string, string>();
    }
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, "export-snapshots", "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope, key: { in: [...snapshotIds] } },
      select: { key: true, value: true },
    });
    return new Map(rows.map((row) => [row.key, ExportedSchema.parse(row.value).batchId]));
  }

  async createExport(scope: TimeScope, batch: TimeExportBatch, tx: TransactionContext) {
    const parsed = TimeExportBatchSchema.parse(batch) as TimeExportBatch;
    const chunks = chunkLines(parsed.lines);
    await this.create(
      scope,
      `exports:${parsed.month}`,
      parsed.id,
      { batch: { ...parsed, lines: [] }, lineChunks: chunks.length },
      tx
    );
    for (const [index, lines] of chunks.entries()) {
      await this.create(
        scope,
        `export-lines:${parsed.month}`,
        chunkKey(parsed.id, index),
        { lines },
        tx
      );
    }
    await this.create(scope, "export-index", parsed.id, { month: parsed.month }, tx);
    // Insert-only: a snapshot that is already in a batch violates the unique key.
    for (const period of parsed.periods) {
      await this.create(
        scope,
        "export-snapshots",
        period.snapshotId,
        { batchId: parsed.id, month: parsed.month },
        tx
      );
    }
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

  /** Every row of one bucket scope (month-scoped buckets only), in key order. */
  private async list(scope: TimeScope, bucket: string, tx?: TransactionContext) {
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, bucket, "");
    return getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope },
      select: { key: true, value: true },
      orderBy: { key: "asc" },
    });
  }
}

const parsePeriod = (value: unknown) => TimePeriodSchema.parse(value) as TimePeriod;

function assemble(header: unknown, lines: TimeExportLine[]): TimeExportBatch {
  const { batch, lineChunks } = HeaderSchema.parse(header);
  if (lines.length !== batch.totals.lineCount || (lineChunks === 0) !== (lines.length === 0)) {
    throw new Error(`Time export ${batch.id} is incomplete`);
  }
  return TimeExportBatchSchema.parse({ ...batch, lines }) as TimeExportBatch;
}
