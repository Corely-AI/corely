import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { createHash } from "node:crypto";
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
import { countedRecordIds } from "../domain/time-export";
import type { TimeScope } from "../application/ports/time-repository.port";

// ext.kv layout (moduleId "time", scope "workspace:<workspaceId>:<bucket>"), TIME-03 buckets.
// Month-scoped buckets keep every list read to one month (index prefix tenant/module/scope):
//   periods:<month>        key <staffId>             TimePeriod (state, version, capped history)
//   snapshots              key <staffId>:<month>:v<n> snapshot or immutable chunk header
//   snapshot-record:<hash> key <snapshotId>          counted-record lookup for approvals
//   snapshot-chunks        key <snapshotId>:<nnnn>     oversized snapshot JSON bytes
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
const SnapshotHeaderSchema = z.object({ jsonChunks: z.number().int().positive() });
const IndexedSnapshotSchema = z.object({
  indexed: z.literal(true),
  snapshot: TimePeriodSnapshotSchema,
});
const SnapshotPeriodSchema = z.object({ staffId: z.string(), month: TimeMonthSchema });
const recordBucket = (recordId: string) =>
  `snapshot-record:${createHash("sha256").update(recordId).digest("hex")}`;
const SnapshotChunkSchema = z.object({ base64: z.string() });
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
    if (!row) {
      return null;
    }
    const indexed = IndexedSnapshotSchema.safeParse(row.value);
    if (indexed.success) {
      return indexed.data.snapshot;
    }
    const header = SnapshotHeaderSchema.safeParse(row.value);
    if (!header.success) {
      return TimePeriodSnapshotSchema.parse(row.value);
    }
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, "snapshot-chunks", "");
    const chunks = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope, key: { startsWith: `${id}:` } },
      select: { key: true, value: true },
    });
    const byKey = new Map(chunks.map((chunk) => [chunk.key, chunk.value]));
    const bytes = Array.from({ length: header.data.jsonChunks }, (_, index) => {
      const chunk = byKey.get(chunkKey(id, index));
      if (!chunk) {
        throw new Error(`Time snapshot ${id} is incomplete`);
      }
      return Buffer.from(SnapshotChunkSchema.parse(chunk).base64, "base64");
    });
    return TimePeriodSnapshotSchema.parse(JSON.parse(Buffer.concat(bytes).toString("utf8")));
  }

  async createSnapshot(scope: TimeScope, snapshot: TimePeriodSnapshot, tx: TransactionContext) {
    const parsed = TimePeriodSnapshotSchema.parse(snapshot);
    const wrapped = { indexed: true, snapshot: parsed };
    const counted = [...countedRecordIds(parsed)];
    if (counted.length) {
      await getPrismaClient(this.prisma, tx).extKv.createMany({
        data: counted.map((recordId) => ({
          ...keyFor(scope, recordBucket(recordId), parsed.id),
          value: { staffId: parsed.staffId, month: parsed.month },
        })),
      });
    }
    if (Buffer.byteLength(JSON.stringify(wrapped), "utf8") <= MAX_VALUE_BYTES) {
      await this.create(scope, "snapshots", snapshot.id, wrapped, tx);
      return;
    }
    const bytes = Buffer.from(JSON.stringify(parsed), "utf8");
    const jsonChunks = Math.ceil(bytes.length / CHUNK_BYTES);
    await this.create(scope, "snapshots", snapshot.id, { jsonChunks, indexed: true }, tx);
    for (let index = 0; index < jsonChunks; index++) {
      const start = index * CHUNK_BYTES;
      const base64 = bytes.subarray(start, start + CHUNK_BYTES).toString("base64");
      await this.create(scope, "snapshot-chunks", chunkKey(snapshot.id, index), { base64 }, tx);
    }
  }

  async periodsWithSnapshotRecords(
    scope: TimeScope,
    recordIds: readonly string[],
    tx?: TransactionContext
  ) {
    if (!recordIds.length) {
      return [];
    }
    const client = getPrismaClient(this.prisma, tx);
    const { tenantId, moduleId, scope: snapshots } = keyFor(scope, "snapshots", "");
    const chunks = keyFor(scope, "snapshot-chunks", "").scope;
    const indexed = await client.extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope: { in: recordIds.map((id) => keyFor(scope, recordBucket(id), "").scope) },
      },
      select: { value: true },
    });

    // Old snapshots have no lookup rows. Match them in PostgreSQL so only period keys leave
    // storage. Legacy chunk bytes are decoded in order, exactly as in snapshot().
    const legacy = await client.$queryRaw<Array<{ staffId: string; month: string }>>`
      WITH legacy AS MATERIALIZED (
        SELECT "key", value FROM ext."ExtKv"
        WHERE "tenantId" = ${tenantId} AND "moduleId" = ${moduleId}
          AND scope = ${snapshots} AND NOT (value ? 'indexed')
      ),
      content AS (
        SELECT value FROM legacy WHERE NOT (value ? 'jsonChunks')
        UNION ALL
        SELECT convert_from(string_agg(decode(c.value ->> 'base64', 'base64'), ''::bytea ORDER BY c."key"), 'UTF8')::jsonb
        FROM legacy s
        JOIN ext."ExtKv" c ON c."tenantId" = ${tenantId} AND c."moduleId" = ${moduleId}
          AND c.scope = ${chunks} AND left(c."key", length(s."key") + 1) = s."key" || ':'
        WHERE s.value ? 'jsonChunks'
        GROUP BY s."key"
      )
      SELECT DISTINCT value ->> 'staffId' AS "staffId", value ->> 'month' AS month
      FROM content
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(value #> '{content,records}') AS records(record)
        WHERE record ->> 'recordId' = ANY(${[...recordIds]}::text[])
          AND (record ->> 'countedSeconds')::numeric > 0
      )
    `;
    return [...indexed.map(({ value }) => SnapshotPeriodSchema.parse(value)), ...legacy];
  }

  async exportHeaders(scope: TimeScope, month: string, tx?: TransactionContext) {
    return (await this.list(scope, `exports:${month}`, tx)).map(({ value }) => {
      const { lines: _lines, ...header } = HeaderSchema.parse(value).batch;
      return header;
    });
  }

  async exportsForMonth(scope: TimeScope, month: string, tx?: TransactionContext) {
    const headers = await this.list(scope, `exports:${month}`, tx);
    const chunks = await this.list(scope, `export-lines:${month}`, tx);
    const lines = new Map<string, TimeExportLine[]>();
    for (const row of chunks) {
      const batchId = row.key.slice(0, row.key.lastIndexOf(":"));
      const batchLines = lines.get(batchId) ?? [];
      batchLines.push(...ChunkSchema.parse(row.value).lines);
      lines.set(batchId, batchLines);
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
    for (const period of parsed.offset ? [] : parsed.periods) {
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
