import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CRM_EXPORT_RETENTION_HOURS,
  CreateCrmExportSchema,
  type CreateCrmExport,
  type CrmExportJob,
  type CrmExportDelivery,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  NotFoundError,
  ValidationError,
  ForbiddenError,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CRM_TABULAR_DOCUMENTS, type CrmTabularDocumentsPort } from "../../../documents/public";
import {
  CRM_EXPORT_REPOSITORY,
  type CrmExportRepository,
  type CrmExportRecord,
} from "../ports/crm-export-repository.port";
import { CrmExportAccessService } from "./crm-export-access.service";
import { CrmExportQueryService } from "./crm-export-query.service";
import { stableDigest } from "../../../../shared/utils/stable-digest";

export const exportExpired = (record: CrmExportRecord) =>
  new Date(record.job.expiresAt).getTime() <= Date.now();
export const exportDocumentScope = (tenantId: string, record: CrmExportRecord) => ({
  tenantId,
  workspaceId: record.workspaceId,
  jobId: record.job.id,
});
const pending = (record: CrmExportRecord) =>
  !exportExpired(record) && record.job.status !== "CANCELED" && record.job.status !== "EXPIRED";

@Injectable()
export class CrmExportService {
  constructor(
    @Inject(CRM_EXPORT_REPOSITORY) private readonly repo: CrmExportRepository,
    @Inject(CRM_TABULAR_DOCUMENTS) private readonly files: CrmTabularDocumentsPort,
    private readonly access: CrmExportAccessService,
    private readonly queries: CrmExportQueryService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  private key(action: string, ctx: UseCaseContext, key: string) {
    return JSON.stringify(["crm.export", action, ctx.tenantId, ctx.workspaceId, ctx.userId, key]);
  }
  private async owned(id: string, ctx: UseCaseContext): Promise<CrmExportRecord> {
    const actor = await this.access.assert(ctx, "DEALS");
    const record = await this.repo.get(actor.tenantId, actor.workspaceId, id);
    if (!record || record.userId !== actor.userId) {
      throw new NotFoundError("Export not found");
    }
    return record;
  }
  async load(id: string, ctx: UseCaseContext): Promise<CrmExportRecord> {
    const record = await this.owned(id, ctx);
    await this.access.assert(ctx, record.job.query ?? record.job.object);
    return record;
  }
  private async visibleSummary(
    record: CrmExportRecord,
    ctx: UseCaseContext
  ): Promise<CrmExportJob> {
    const job = this.summary(record);
    try {
      await this.access.assert(ctx, record.job.query ?? record.job.object);
      return job;
    } catch (error) {
      if (!(error instanceof ForbiddenError)) {
        throw error;
      }
      const terminal = job.status === "CANCELED" || job.status === "EXPIRED";
      return {
        ...job,
        query: null,
        rowCount: null,
        byteCount: null,
        canDownload: false,
        status: terminal ? job.status : "BLOCKED",
        reason: terminal ? null : "ACCESS",
      };
    }
  }
  summary(record: CrmExportRecord): CrmExportJob {
    return exportExpired(record) || record.job.status === "EXPIRED"
      ? {
          ...record.job,
          status: "EXPIRED",
          query: null,
          reason: null,
          rowCount: null,
          byteCount: null,
          canDownload: false,
        }
      : record.job;
  }
  assertActive(record: CrmExportRecord) {
    if (exportExpired(record) || record.job.status === "EXPIRED") {
      throw new ConflictError("Export expired; create another export");
    }
  }
  async get(id: string, ctx: UseCaseContext) {
    return this.visibleSummary(await this.owned(id, ctx), ctx);
  }
  async list(ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx, "DEALS");
    const indexes = await this.repo.indexes(actor.tenantId, actor.workspaceId, actor.userId);
    const jobs: CrmExportJob[] = [];
    for (const id of new Set([...indexes.active, ...indexes.recent])) {
      const record = await this.repo.get(actor.tenantId, actor.workspaceId, id);
      if (!record || record.userId !== actor.userId) {
        continue;
      }
      jobs.push(await this.visibleSummary(record, ctx));
    }
    return { items: jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  }
  async fact(
    action: "created" | "retried" | "completed" | "canceled" | "blocked" | "expired" | "downloaded",
    tenantId: string,
    record: CrmExportRecord,
    tx: TransactionContext
  ) {
    const payload = {
      workspaceId: record.workspaceId,
      jobId: record.job.id,
      object: record.job.object,
      version: record.job.version,
      rowCount: record.job.rowCount,
      byteCount: record.job.byteCount,
      reason: record.job.reason,
    };
    await this.audit.log(
      {
        tenantId,
        userId: record.userId,
        action: "crm.export." + action,
        entityType: "crm.export",
        entityId: record.job.id,
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue({ tenantId, eventType: "crm.export." + action, payload }, tx);
  }
  async enqueue(tenantId: string, record: CrmExportRecord, tx: TransactionContext) {
    const payload: CrmExportDelivery = {
      workspaceId: record.workspaceId,
      jobId: record.job.id,
      version: record.job.version,
    };
    await this.outbox.enqueue({ tenantId, eventType: "crm.export.requested", payload }, tx);
  }
  async create(raw: CreateCrmExport, ctx: UseCaseContext) {
    const input = CreateCrmExportSchema.parse(raw);
    const actor = await this.access.assert(ctx, input.query);
    const id = await this.commands.runTransactional(
      this.key("create", ctx, input.idempotencyKey),
      async (tx) => {
        await this.access.assert(ctx, input.query, tx);
        await this.repo.lock(actor.tenantId, actor.workspaceId, "user:" + actor.userId, tx);
        const indexes = await this.repo.indexes(
          actor.tenantId,
          actor.workspaceId,
          actor.userId,
          tx
        );
        const active: string[] = [];
        for (const previous of indexes.active) {
          const record = await this.repo.get(actor.tenantId, actor.workspaceId, previous, tx);
          if (record?.userId === actor.userId && pending(record)) {
            active.push(previous);
          }
        }
        if (active.length >= 20) {
          throw new ValidationError("Remove an existing export before creating another");
        }
        const resolvedQuery = await this.queries.resolve(input.query, ctx);
        const now = new Date();
        const jobId = randomUUID();
        const record: CrmExportRecord = {
          userId: actor.userId,
          workspaceId: actor.workspaceId,
          resolvedQuery,
          documentId: null,
          dataFingerprint: null,
          artifactFingerprint: null,
          job: {
            id: jobId,
            object: input.query.object,
            query: input.query,
            status: "QUEUED",
            version: 1,
            rowCount: null,
            byteCount: null,
            reason: null,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
            expiresAt: new Date(
              now.getTime() + CRM_EXPORT_RETENTION_HOURS * 3_600_000
            ).toISOString(),
            canDownload: false,
          },
        };
        await this.repo.save(actor.tenantId, record, tx);
        await this.repo.saveIndexes(
          actor.tenantId,
          actor.workspaceId,
          actor.userId,
          {
            active: [jobId, ...active],
            recent: [jobId, ...indexes.recent].slice(0, 20),
          },
          tx
        );
        await this.fact("created", actor.tenantId, record, tx);
        await this.enqueue(actor.tenantId, record, tx);
        await this.outbox.enqueue(
          {
            tenantId: actor.tenantId,
            eventType: "crm.export.expire",
            payload: { workspaceId: actor.workspaceId, jobId },
            availableAt: new Date(record.job.expiresAt),
          },
          tx
        );
        return jobId;
      },
      stableDigest(input.query)
    );
    return this.get(id, ctx);
  }
  async resume(id: string, key: string, ctx: UseCaseContext) {
    const loaded = await this.load(id, ctx);
    this.assertActive(loaded);
    await this.commands.runTransactional(
      this.key("resume:" + id, ctx, key),
      async (tx) => {
        await this.repo.lock(ctx.tenantId, loaded.workspaceId, id, tx);
        const record = await this.repo.get(ctx.tenantId, loaded.workspaceId, id, tx);
        if (!record || record.userId !== ctx.userId) {
          throw new NotFoundError("Export not found");
        }
        this.assertActive(record);
        if (!record.job.query || !["QUEUED", "BLOCKED"].includes(record.job.status)) {
          throw new ConflictError("This export has no work to retry");
        }
        if (
          record.job.status === "QUEUED" &&
          Date.now() - new Date(record.job.updatedAt).getTime() < 30_000
        ) {
          throw new ConflictError("Retry after 30 seconds without export progress");
        }
        if (record.job.version >= 20) {
          throw new ConflictError("Create another export after 20 attempts");
        }
        await this.access.assert(ctx, record.job.query, tx);
        record.resolvedQuery = await this.queries.resolve(record.job.query, ctx);
        record.job.version++;
        record.job.status = "QUEUED";
        record.job.reason = null;
        record.job.rowCount = null;
        record.job.byteCount = null;
        record.job.canDownload = false;
        record.job.updatedAt = new Date().toISOString();
        record.documentId = null;
        record.dataFingerprint = null;
        record.artifactFingerprint = null;
        await this.repo.save(ctx.tenantId, record, tx);
        await this.fact("retried", ctx.tenantId, record, tx);
        await this.enqueue(ctx.tenantId, record, tx);
        return id;
      },
      stableDigest(id)
    );
    return this.get(id, ctx);
  }
  async cancel(id: string, key: string, ctx: UseCaseContext) {
    const loaded = await this.owned(id, ctx);
    this.assertActive(loaded);
    await this.commands.runTransactional(
      this.key("cancel:" + id, ctx, key),
      async (tx) => {
        await this.repo.lock(ctx.tenantId, loaded.workspaceId, id, tx);
        const record = await this.repo.get(ctx.tenantId, loaded.workspaceId, id, tx);
        if (!record || record.userId !== ctx.userId) {
          throw new NotFoundError("Export not found");
        }
        this.assertActive(record);
        await this.access.assert(ctx, "DEALS", tx);
        if (record.job.status === "CANCELED") {
          return id;
        }
        this.redact(record, "CANCELED");
        record.job.version++;
        await this.repo.save(ctx.tenantId, record, tx);
        await this.fact("canceled", ctx.tenantId, record, tx);
        await this.outbox.enqueue(
          {
            tenantId: ctx.tenantId,
            eventType: "crm.export.cleanup",
            payload: { workspaceId: record.workspaceId, jobId: id },
          },
          tx
        );
        return id;
      },
      stableDigest(id)
    );
    return this.get(id, ctx);
  }
  async block(
    tenantId: string,
    delivery: CrmExportDelivery,
    reason: NonNullable<CrmExportJob["reason"]>
  ) {
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lock(tenantId, delivery.workspaceId, delivery.jobId, tx);
      const record = await this.repo.get(tenantId, delivery.workspaceId, delivery.jobId, tx);
      if (!record || record.job.version !== delivery.version || !pending(record)) {
        return;
      }
      if (record.job.status === "BLOCKED" && record.job.reason === reason) {
        return;
      }
      record.job.status = "BLOCKED";
      record.job.reason = reason;
      record.job.canDownload = false;
      record.job.updatedAt = new Date().toISOString();
      await this.repo.save(tenantId, record, tx);
      await this.fact("blocked", tenantId, record, tx);
    });
  }
  private redact(record: CrmExportRecord, status: "EXPIRED" | "CANCELED") {
    record.job = {
      ...record.job,
      status,
      query: null,
      reason: null,
      rowCount: null,
      byteCount: null,
      canDownload: false,
      updatedAt: new Date().toISOString(),
    };
    record.resolvedQuery = null;
    record.documentId = null;
    record.dataFingerprint = null;
    record.artifactFingerprint = null;
  }
  async expire(tenantId: string, workspaceId: string, id: string) {
    const found = await this.repo.get(tenantId, workspaceId, id);
    if (!found) {
      return;
    }
    if (!exportExpired(found)) {
      throw new Error("Export expiration has not reached its deadline");
    }
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lock(tenantId, workspaceId, id, tx);
      const record = await this.repo.get(tenantId, workspaceId, id, tx);
      if (!record || record.job.status === "EXPIRED") {
        return;
      }
      if (!exportExpired(record)) {
        throw new Error("Export expiration has not reached its deadline");
      }
      this.redact(record, "EXPIRED");
      await this.repo.save(tenantId, record, tx);
      await this.fact("expired", tenantId, record, tx);
    });
    await this.cleanup(tenantId, workspaceId, id);
  }
  async cleanup(tenantId: string, workspaceId: string, id: string) {
    const record = await this.repo.get(tenantId, workspaceId, id);
    if (record && ["EXPIRED", "CANCELED"].includes(record.job.status)) {
      await this.files.purge(exportDocumentScope(tenantId, record));
    }
  }
}
