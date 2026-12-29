import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import {
  DriveFilingDestinationSchema,
  DriveFilingModeSchema,
  DriveFilingRecordSchema,
  DriveFolderIdSchema,
  type DriveFilingSource,
} from "@corely/contracts";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../../shared/ports/idempotency-storage.port";
import type { DriveWorkspace } from "../oauth/google-drive-connection";

const moduleId = "integrations.drive-filing";
const destinationSchema = DriveFilingDestinationSchema.extend({
  accountId: z.string().uuid(),
  authorizedBy: z.string().min(1),
  configuredAt: z.string().datetime(),
});
const fileSchema = DriveFilingRecordSchema.extend({
  destinationRevision: z.string().uuid(),
  folderId: DriveFolderIdSchema,
  accountId: z.string().uuid(),
  actorId: z.string().min(1),
  trigger: DriveFilingModeSchema.default("manual"),
  partKey: z.string().min(1),
  remoteId: DriveFolderIdSchema.nullable(),
});
export type DriveDestinationRecord = z.infer<typeof destinationSchema>;
export type DriveFilingJob = z.infer<typeof fileSchema>;

@Injectable()
export class DriveFilingStore {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly idempotency: IdempotencyStoragePort
  ) {}

  transaction<T>(scope: DriveWorkspace, work: (tx: TransactionContext) => Promise<T>) {
    return this.uow.withinTransaction(async (tx) => {
      await this.idempotency.lock?.(moduleId, scope.tenantId, scope.workspaceId, tx);
      return work(tx);
    });
  }

  async destination(scope: DriveWorkspace, tx?: TransactionContext) {
    const row = await this.kv.get({ ...this.workspace(scope), key: "destination" }, tx);
    return row ? destinationSchema.parse(row.value) : null;
  }

  async saveDestination(
    scope: DriveWorkspace,
    value: DriveDestinationRecord,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...this.workspace(scope), key: "destination", value }, tx);
  }

  async job(scope: DriveWorkspace, source: DriveFilingSource, id: string, tx?: TransactionContext) {
    const row = await this.kv.get({ ...this.source(scope, source), key: id }, tx);
    return row ? fileSchema.parse(row.value) : null;
  }

  async save(scope: DriveWorkspace, job: DriveFilingJob, tx: TransactionContext) {
    await this.kv.set({ ...this.source(scope, job.source), key: job.id, value: job }, tx);
  }

  async history(scope: DriveWorkspace, source: DriveFilingSource) {
    const rows = await this.kv.list(this.source(scope, source));
    return rows
      .map(({ value }) => fileSchema.parse(value))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  private workspace({ tenantId, workspaceId }: DriveWorkspace) {
    return { tenantId, moduleId, scope: `workspace:${workspaceId}` };
  }

  private source(scope: DriveWorkspace, source: DriveFilingSource) {
    const base = this.workspace(scope);
    return { ...base, scope: `${base.scope}:source:${source.kind}:${source.id}` };
  }
}
