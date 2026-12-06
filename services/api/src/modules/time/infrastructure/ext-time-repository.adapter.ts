import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  TimeCorrectionSchema,
  TimeRecordSchema,
  TimeStaffLinkSchema,
  TimeSyncErrorSchema,
  TimeSyncResultSchema,
  type TimeCorrection,
  type TimeRecord,
  type TimeStaffLink,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  TimeRange,
  TimeReplay,
  TimeRepositoryPort,
  TimeScope,
  TimeSourceState,
} from "../application/ports/time-repository.port";

// ext.kv layout (moduleId "time", scope "workspace:<workspaceId>:<bucket>"):
// Queries use the Prisma `extKv` model directly because the shared ExtKvPort `list`/`delete`
// accept neither a transaction nor JSON-path filters, which the locked Time transactions and
// bounded window reads need. Single-key get/set still go through PrismaExtKvAdapter.
//   records      key clockify:<entryId>   TimeRecord (unique per workspace, provider, entry)
//   corrections  key <correctionId>       TimeCorrection
//   links        key <staffId>            TimeStaffLink
//   source       key clockify             TimeSourceState
//   commands     key <command hash>       TimeReplay
const keyFor = (scope: TimeScope, bucket: string, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: "time",
  scope: `workspace:${scope.workspaceId}:${bucket}`,
  key,
});
const nullableInstant = z.string().datetime().nullable();
const sourceStateSchema = z
  .object({
    lastAttemptAt: nullableInstant,
    lastSuccessfulSyncAt: nullableInstant,
    lastError: TimeSyncErrorSchema.nullable(),
    partial: z.boolean(),
    windowFrom: nullableInstant,
    windowTo: nullableInstant,
    lastResult: TimeSyncResultSchema.nullable(),
    lease: z.object({ syncId: z.string(), startedAt: z.string().datetime() }).nullable(),
  })
  .strict();
const replaySchema = z.object({ fingerprint: z.string(), result: z.unknown() }).strict();
const EMPTY_STATE: TimeSourceState = {
  lastAttemptAt: null,
  lastSuccessfulSyncAt: null,
  lastError: null,
  partial: false,
  windowFrom: null,
  windowTo: null,
  lastResult: null,
  lease: null,
};

@Injectable()
export class ExtTimeRepositoryAdapter implements TimeRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(scope: TimeScope, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    const lock = JSON.stringify(["time", scope.tenantId, scope.workspaceId]);
    return this.prisma.$transaction(
      async (client) => {
        // Serialize every Time writer in this workspace (imports, corrections, links).
        await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
        return work(client as unknown as TransactionContext);
      },
      { timeout: 30000 }
    );
  }

  async recordsForStaffBetween(
    scope: TimeScope,
    staffId: string,
    range: TimeRange,
    tx?: TransactionContext
  ) {
    return this.records(scope, range, { path: ["staffId"], equals: staffId }, tx, true);
  }

  async recordsForProviderUserBetween(
    scope: TimeScope,
    providerUserId: string,
    range: TimeRange,
    tx?: TransactionContext
  ) {
    return this.records(scope, range, { path: ["providerUserId"], equals: providerUserId }, tx);
  }

  async recordsBetween(scope: TimeScope, range: TimeRange, tx?: TransactionContext) {
    return this.records(scope, range, null, tx, true);
  }

  async recordsByIds(scope: TimeScope, ids: readonly string[], tx?: TransactionContext) {
    if (ids.length === 0) {
      return [];
    }
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, "records", "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope, key: { in: [...new Set(ids)] } },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => parseRecord(row.value));
  }

  async saveRecord(scope: TimeScope, record: TimeRecord, tx: TransactionContext) {
    const value = TimeRecordSchema.parse(record) as TimeRecord;
    // Denormalized latest source start, so month and sync windows are read with a JSON range
    // filter instead of loading the whole workspace history. Stripped again on read.
    const indexStartAt = value.revisions[value.revisions.length - 1].startAt;
    await this.kv.set(
      { ...keyFor(scope, "records", record.id), value: { ...value, indexStartAt } },
      tx
    );
  }

  async correctionsForStaff(scope: TimeScope, staffId: string, tx?: TransactionContext) {
    return (await this.byPath(scope, "corrections", "staffId", staffId, tx)).map(parseCorrection);
  }

  async correctionsByStatus(
    scope: TimeScope,
    status: TimeCorrection["status"],
    tx?: TransactionContext
  ) {
    return (await this.byPath(scope, "corrections", "status", status, tx)).map(parseCorrection);
  }

  async correction(scope: TimeScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "corrections", id), tx);
    return row ? parseCorrection(row.value) : null;
  }

  async saveCorrection(scope: TimeScope, correction: TimeCorrection, tx: TransactionContext) {
    await this.kv.set(
      {
        ...keyFor(scope, "corrections", correction.id),
        value: TimeCorrectionSchema.parse(correction),
      },
      tx
    );
  }

  async links(scope: TimeScope, tx?: TransactionContext) {
    return (await this.list(scope, "links", tx)).map(
      (value) => TimeStaffLinkSchema.parse(value) as TimeStaffLink
    );
  }

  async saveLink(scope: TimeScope, link: TimeStaffLink, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "links", link.staffId), value: TimeStaffLinkSchema.parse(link) },
      tx
    );
  }

  async deleteLink(scope: TimeScope, staffId: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.deleteMany({
      where: keyFor(scope, "links", staffId),
    });
  }

  async sourceState(scope: TimeScope, tx?: TransactionContext): Promise<TimeSourceState> {
    const row = await this.kv.get(keyFor(scope, "source", "clockify"), tx);
    return row ? (sourceStateSchema.parse(row.value) as TimeSourceState) : { ...EMPTY_STATE };
  }

  async saveSourceState(scope: TimeScope, state: TimeSourceState, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "source", "clockify"), value: sourceStateSchema.parse(state) },
      tx
    );
  }

  async replay(scope: TimeScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "commands", key), tx);
    return row ? (replaySchema.parse(row.value) as TimeReplay) : null;
  }

  async saveReplay(scope: TimeScope, key: string, replay: TimeReplay, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, "commands", key), value: replay }, tx);
  }

  private async list(scope: TimeScope, bucket: string, tx?: TransactionContext) {
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, bucket, "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { tenantId, moduleId, scope: kvScope },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => row.value);
  }

  private async records(
    scope: TimeScope,
    range: TimeRange,
    match: { path: string[]; equals: string } | null,
    tx?: TransactionContext,
    includeIntersecting = false
  ) {
    const { tenantId, moduleId, scope: kvScope } = keyFor(scope, "records", "");
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope: kvScope,
        AND: [
          {
            OR: [
              { value: { path: ["indexStartAt"], gte: range.from } },
              ...(includeIntersecting
                ? [{ value: { path: ["revisions", "-1", "endAt"], gt: range.from } }]
                : []),
            ],
          },
          { value: { path: ["indexStartAt"], lt: range.to } },
          ...(match ? [{ value: match }] : []),
        ],
      },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => parseRecord(row.value));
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

const parseRecord = (value: unknown) => {
  const record = { ...(value as Record<string, unknown>) };
  delete record.indexStartAt;
  return TimeRecordSchema.parse(record) as TimeRecord;
};
const parseCorrection = (value: unknown) => TimeCorrectionSchema.parse(value) as TimeCorrection;
