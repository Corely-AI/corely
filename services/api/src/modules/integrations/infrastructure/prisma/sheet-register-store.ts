import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  SheetPublishSchema,
  SheetRecordSchema,
  SheetRegisterMappingSchema,
  type SheetSource,
} from "@corely/contracts";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../../shared/ports/idempotency-storage.port";
import type { SheetWorkspace } from "../oauth/google-sheets-connection";

const moduleId = "integrations.sheets-register";
const mappingSchema = SheetRegisterMappingSchema.extend({ account: z.string().uuid() });
const jobSchema = SheetRecordSchema.extend({
  id: z.string(),
  actor: z.string(),
  mappingVersion: z.string().uuid(),
  target: z.string(),
  command: SheetPublishSchema,
  signature: z.string().nullable(),
});
export type StoredSheetMapping = z.infer<typeof mappingSchema>;
export type SheetJob = z.infer<typeof jobSchema>;

@Injectable()
export class SheetRegisterStore {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly idempotency: IdempotencyStoragePort
  ) {}

  transaction<T>(scope: SheetWorkspace, callback: (tx: TransactionContext) => Promise<T>) {
    return this.uow.withinTransaction(async (tx) => {
      await this.idempotency.lock?.(moduleId, scope.tenantId, scope.workspaceId, tx);
      return callback(tx);
    });
  }

  async mapping(scope: SheetWorkspace, tx?: TransactionContext) {
    const row = await this.kv.get({ ...this.scope(scope), key: "mapping" }, tx);
    return row ? mappingSchema.parse(row.value) : null;
  }

  saveMapping(scope: SheetWorkspace, value: StoredSheetMapping, tx: TransactionContext) {
    return this.kv.set({ ...this.scope(scope), key: "mapping", value }, tx);
  }

  async job(scope: SheetWorkspace, source: SheetSource, id: string, tx?: TransactionContext) {
    const row = await this.kv.get({ ...this.source(scope, source), key: id }, tx);
    return row ? jobSchema.parse(row.value) : null;
  }

  async jobs(scope: SheetWorkspace, source: SheetSource) {
    const rows = await this.kv.list(this.source(scope, source));
    return rows
      .map(({ value }) => jobSchema.parse(value))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  saveJob(scope: SheetWorkspace, source: SheetSource, job: SheetJob, tx: TransactionContext) {
    return this.kv.set({ ...this.source(scope, source), key: job.id, value: job }, tx);
  }

  private scope({ tenantId, workspaceId }: SheetWorkspace) {
    return { tenantId, moduleId, scope: `workspace:${workspaceId}` };
  }

  private source(scope: SheetWorkspace, source: SheetSource) {
    const prefix = this.scope(scope);
    return { ...prefix, scope: `${prefix.scope}:${source.kind}:${source.id}` };
  }
}
