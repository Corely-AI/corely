import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type {
  CrmImportUpload,
  CrmImportConfigure,
  CrmImportConfirm,
  CrmImportJob,
  CrmImportBatch,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CRM_TABULAR_DOCUMENTS, type CrmTabularDocumentsPort } from "../../../documents/public";
import {
  CRM_IMPORT_REPOSITORY,
  type CrmImportRepository,
  type CrmImportRecord,
} from "../ports/crm-import-repository.port";
import { CrmImportAccessService } from "./crm-import-access.service";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { parseCrmCsv } from "../../domain/crm-csv";
import { validateImportMapping } from "../../domain/crm-import-mapping";

const hash = stableDigest;
const expired = (record: CrmImportRecord) => new Date(record.job.expiresAt).getTime() <= Date.now();
@Injectable()
export class CrmImportService {
  constructor(
    @Inject(CRM_IMPORT_REPOSITORY) private readonly repo: CrmImportRepository,
    @Inject(CRM_TABULAR_DOCUMENTS) private readonly files: CrmTabularDocumentsPort,
    private readonly access: CrmImportAccessService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  private key(action: string, ctx: UseCaseContext, key: string) {
    return JSON.stringify(["crm.import", action, ctx.tenantId, ctx.workspaceId, ctx.userId, key]);
  }
  private scope(record: CrmImportRecord, tenantId: string) {
    return { tenantId, workspaceId: record.workspaceId, jobId: record.job.id };
  }
  private async load(id: string, ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx);
    const record = await this.repo.get(actor.tenantId, actor.workspaceId, id);
    if (!record || record.userId !== actor.userId) {
      throw new NotFoundError("Import not found");
    }
    await this.access.assert(actor, record.job.destination);
    return record;
  }
  private active(record: CrmImportRecord) {
    if (expired(record) || record.job.status === "EXPIRED") {
      throw new ConflictError("This import expired; upload the file again");
    }
  }
  private summary(record: CrmImportRecord): CrmImportJob {
    return expired(record)
      ? {
          ...record.job,
          status: "EXPIRED",
          fileName: "",
          headers: [],
          sample: [],
          mapping: null,
          previewToken: null,
          error: null,
          hasErrorReport: false,
        }
      : record.job;
  }
  async get(id: string, ctx: UseCaseContext) {
    return this.summary(await this.load(id, ctx));
  }
  async list(ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx);
    const ids = await this.repo.recentIds(actor.tenantId, actor.workspaceId, actor.userId);
    const items: CrmImportJob[] = [];
    for (const id of ids) {
      const record = await this.repo.get(actor.tenantId, actor.workspaceId, id);
      if (record?.userId === actor.userId) {
        try {
          await this.access.assert(actor, record.job.destination);
          items.push(this.summary(record));
        } catch (error) {
          if (!(error instanceof Error) || !("code" in error) || error.code !== "FORBIDDEN") {
            throw error;
          }
        }
      }
    }
    return { items };
  }
  async upload(input: CrmImportUpload, ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx, input.destination);
    if (
      !input.fileName.toLowerCase().endsWith(".csv") ||
      [...input.fileName].some((char) => char.charCodeAt(0) < 32 || char === "/" || char === "\\")
    ) {
      throw new ValidationError("Use a CSV file with a plain filename");
    }
    const bytes = Buffer.from(input.base64, "base64");
    if (bytes.toString("base64") !== input.base64) {
      throw new ValidationError("Invalid file encoding");
    }
    let table: ReturnType<typeof parseCrmCsv>;
    try {
      table = parseCrmCsv(bytes, input.delimiter === "AUTO" ? undefined : input.delimiter);
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : "Invalid CSV");
    }
    const sourceHash = createHash("sha256").update(bytes).digest("hex");
    const id = "crm-import-" + hash([actor, input.idempotencyKey]).slice(0, 32);
    const fingerprint = hash([input.destination, input.fileName, sourceHash, table.delimiter]);
    await this.commands.runTransactional(
      this.key("reserve", actor, input.idempotencyKey),
      async (tx) => {
        await this.repo.lock(actor.tenantId, actor.workspaceId, "index:" + actor.userId, tx);
        const recent = await this.repo.recentIds(
          actor.tenantId,
          actor.workspaceId,
          actor.userId,
          tx
        );
        const activeIds: string[] = [];
        for (const existing of recent) {
          const record = await this.repo.get(actor.tenantId, actor.workspaceId, existing, tx);
          if (
            record &&
            !expired(record) &&
            !["COMPLETED", "PARTIAL", "CANCELED", "EXPIRED"].includes(record.job.status)
          ) {
            activeIds.push(existing);
          }
        }
        if (activeIds.length >= 5) {
          throw new ValidationError("Finish the current imports before starting another");
        }
        const now = new Date().toISOString();
        const record: CrmImportRecord = {
          userId: actor.userId,
          workspaceId: actor.workspaceId,
          sourceHash,
          sourceDocumentId: null,
          errorDocumentId: null,
          cursor: 0,
          resumePhase: null,
          job: {
            id,
            destination: input.destination,
            fileName: input.fileName,
            headers: table.headers,
            sample: table.rows.slice(0, 5).map((row) => row.map((cell) => cell.slice(0, 200))),
            delimiter: table.delimiter,
            status: "UPLOADING",
            version: 0,
            mapping: null,
            previewToken: null,
            error: null,
            hasErrorReport: false,
            counts: {
              total: table.rows.length,
              processed: 0,
              created: 0,
              updated: 0,
              skipped: 0,
              errors: 0,
            },
            createdAt: now,
            updatedAt: now,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          },
        };
        await this.repo.save(actor.tenantId, record, tx);
        await this.repo.saveRecentIds(
          actor.tenantId,
          actor.workspaceId,
          actor.userId,
          [
            id,
            ...activeIds,
            ...recent.filter((other) => other !== id && !activeIds.includes(other)),
          ],
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId: actor.tenantId,
            eventType: "crm.import.expire",
            payload: { workspaceId: actor.workspaceId, jobId: id },
            availableAt: new Date(record.job.expiresAt),
          },
          tx
        );
        return id;
      },
      fingerprint
    );
    await this.commands.runTransactional(
      this.key("source", actor, input.idempotencyKey),
      async (tx) => {
        await this.repo.lock(actor.tenantId, actor.workspaceId, id, tx);
        const record = await this.repo.get(actor.tenantId, actor.workspaceId, id, tx);
        if (!record || record.userId !== actor.userId) {
          throw new NotFoundError("Import not found");
        }
        this.active(record);
        if (record.job.status !== "UPLOADING") {
          return id;
        }
        await this.access.assert(actor, record.job.destination, tx);
        record.sourceDocumentId = await this.files.write(
          this.scope(record, actor.tenantId),
          "source",
          { fileName: input.fileName, bytes },
          tx
        );
        record.job.status = "UPLOADED";
        record.job.updatedAt = new Date().toISOString();
        await this.repo.save(actor.tenantId, record, tx);
        await this.audit.log(
          {
            tenantId: actor.tenantId,
            userId: actor.userId,
            action: "crm.import.uploaded",
            entityType: "crm.import",
            entityId: id,
            metadata: { destination: record.job.destination, rows: record.job.counts.total },
          },
          tx
        );
        return id;
      },
      fingerprint
    );
    return this.get(id, actor);
  }
  async configure(id: string, input: CrmImportConfigure, ctx: UseCaseContext) {
    const current = await this.load(id, ctx);
    this.active(current);
    try {
      validateImportMapping(current.job.destination, input.mapping, current.job.headers.length);
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : "Invalid mapping");
    }
    await this.commands.runTransactional(
      this.key("configure:" + id, ctx, input.idempotencyKey),
      async (tx) => {
        await this.repo.lock(ctx.tenantId, ctx.workspaceId!, id, tx);
        const record = await this.repo.get(ctx.tenantId, ctx.workspaceId!, id, tx);
        if (!record || record.userId !== ctx.userId) {
          throw new NotFoundError("Import not found");
        }
        this.active(record);
        await this.access.assert(ctx, record.job.destination, tx);
        if (
          !record.sourceDocumentId ||
          !["UPLOADED", "READY"].includes(record.job.status) ||
          record.job.version >= 5
        ) {
          throw new ConflictError("This import cannot be remapped; start another import if needed");
        }
        record.job.mapping = input.mapping;
        record.job.version++;
        record.cursor = 0;
        record.resumePhase = "PREVIEW";
        record.job.status = "PREVIEW_QUEUED";
        record.job.previewToken = null;
        record.job.error = null;
        record.job.hasErrorReport = false;
        record.errorDocumentId = null;
        record.job.updatedAt = new Date().toISOString();
        record.job.counts = {
          total: record.job.counts.total,
          processed: 0,
          created: 0,
          updated: 0,
          skipped: 0,
          errors: 0,
        };
        await this.repo.save(ctx.tenantId, record, tx);
        await this.enqueue(record, ctx.tenantId, "PREVIEW", tx);
        return id;
      },
      hash([id, input.mapping])
    );
    return this.get(id, ctx);
  }
  async confirm(id: string, input: CrmImportConfirm, ctx: UseCaseContext) {
    const current = await this.load(id, ctx);
    this.active(current);
    await this.commands.runTransactional(
      this.key("confirm:" + id, ctx, input.idempotencyKey),
      async (tx) => {
        await this.repo.lock(ctx.tenantId, ctx.workspaceId!, id, tx);
        const record = await this.repo.get(ctx.tenantId, ctx.workspaceId!, id, tx);
        if (!record || record.userId !== ctx.userId) {
          throw new NotFoundError("Import not found");
        }
        this.active(record);
        await this.access.assert(ctx, record.job.destination, tx);
        if (record.job.status !== "READY" || record.job.previewToken !== input.previewToken) {
          throw new ConflictError("Review the current import preview before confirming");
        }
        const planned = record.job.counts;
        record.job.status = "QUEUED";
        record.cursor = 0;
        record.resumePhase = "APPLY";
        record.job.updatedAt = new Date().toISOString();
        record.job.counts = {
          total: planned.total,
          processed: 0,
          created: 0,
          updated: 0,
          skipped: 0,
          errors: 0,
        };
        await this.repo.save(ctx.tenantId, record, tx);
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId!,
            action: "crm.import.confirmed",
            entityType: "crm.import",
            entityId: id,
            metadata: { planned },
          },
          tx
        );
        await this.enqueue(record, ctx.tenantId, "APPLY", tx);
        return id;
      },
      hash([id, input.previewToken])
    );
    return this.get(id, ctx);
  }
  async resume(id: string, idempotencyKey: string, ctx: UseCaseContext) {
    const current = await this.load(id, ctx);
    this.active(current);
    await this.commands.runTransactional(
      this.key("resume:" + id, ctx, idempotencyKey),
      async (tx) => {
        await this.repo.lock(ctx.tenantId, ctx.workspaceId!, id, tx);
        const record = await this.repo.get(ctx.tenantId, ctx.workspaceId!, id, tx);
        if (!record || record.userId !== ctx.userId) {
          throw new NotFoundError("Import not found");
        }
        this.active(record);
        await this.access.assert(ctx, record.job.destination, tx);
        if (
          !["BLOCKED", "PREVIEW_QUEUED", "PREVIEWING", "QUEUED", "RUNNING"].includes(
            record.job.status
          ) ||
          !record.resumePhase
        ) {
          throw new ConflictError("This import has no blocked work to resume");
        }
        if (
          record.job.status !== "BLOCKED" &&
          Date.now() - new Date(record.job.updatedAt).getTime() < 30_000
        ) {
          throw new ConflictError("Retry after 30 seconds without import progress");
        }
        record.job.status = record.resumePhase === "PREVIEW" ? "PREVIEW_QUEUED" : "QUEUED";
        record.job.error = null;
        record.job.updatedAt = new Date().toISOString();
        await this.repo.save(ctx.tenantId, record, tx);
        await this.enqueue(record, ctx.tenantId, record.resumePhase, tx);
        return id;
      },
      hash(id)
    );
    return this.get(id, ctx);
  }
  async cancel(id: string, idempotencyKey: string, ctx: UseCaseContext) {
    await this.load(id, ctx);
    await this.commands.runTransactional(
      this.key("cancel:" + id, ctx, idempotencyKey),
      async (tx) => {
        await this.repo.lock(ctx.tenantId, ctx.workspaceId!, id, tx);
        const record = await this.repo.get(ctx.tenantId, ctx.workspaceId!, id, tx);
        if (!record || record.userId !== ctx.userId) {
          throw new NotFoundError("Import not found");
        }
        this.active(record);
        await this.access.assert(ctx, record.job.destination, tx);
        if (["COMPLETED", "PARTIAL", "CANCELED"].includes(record.job.status)) {
          return id;
        }
        record.job.status = "CANCELED";
        record.resumePhase = null;
        record.job.error = null;
        record.job.updatedAt = new Date().toISOString();
        await this.repo.save(ctx.tenantId, record, tx);
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId!,
            action: "crm.import.canceled",
            entityType: "crm.import",
            entityId: id,
            metadata: { processed: record.job.counts.processed },
          },
          tx
        );
        return id;
      },
      hash(id)
    );
    return this.get(id, ctx);
  }
  async rows(id: string, offset: number, ctx: UseCaseContext) {
    const record = await this.load(id, ctx);
    this.active(record);
    const items = await this.repo.rows(
      ctx.tenantId,
      record.workspaceId,
      id,
      record.job.version,
      offset,
      50
    );
    return {
      items: items.map((item) => item.row),
      nextOffset: offset + 50 < record.job.counts.processed ? offset + 50 : null,
    };
  }
  async errorReport(id: string, ctx: UseCaseContext) {
    const record = await this.load(id, ctx);
    this.active(record);
    if (!record.errorDocumentId) {
      throw new NotFoundError("Error report not found");
    }
    const bytes = await this.files.read(this.scope(record, ctx.tenantId), record.errorDocumentId);
    if (!bytes) {
      throw new NotFoundError("Error report not found");
    }
    return bytes;
  }
  async enqueue(
    record: CrmImportRecord,
    tenantId: string,
    phase: CrmImportBatch["phase"],
    tx: Parameters<OutboxPort["enqueue"]>[1]
  ) {
    const payload: CrmImportBatch = {
      workspaceId: record.workspaceId,
      jobId: record.job.id,
      version: record.job.version,
      start: record.cursor,
      phase,
    };
    await this.outbox.enqueue({ tenantId, eventType: "crm.import.batch", payload }, tx);
  }
  async expire(tenantId: string, workspaceId: string, id: string) {
    const record = await this.repo.get(tenantId, workspaceId, id);
    if (!record) {
      return;
    }
    if (!expired(record)) {
      throw new Error("Import expiration has not reached its deadline");
    }
    // Workers take the same job lock before every row, so no row PII can be written after this tombstone.
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lock(tenantId, workspaceId, id, tx);
      const current = await this.repo.get(tenantId, workspaceId, id, tx);
      if (!current) {
        return;
      }
      current.job = this.summary(current);
      current.sourceDocumentId = null;
      current.errorDocumentId = null;
      current.sourceHash = "";
      current.resumePhase = null;
      current.job.updatedAt = new Date().toISOString();
      await this.repo.save(tenantId, current, tx);
    });
    // Retry cleanup even when the tombstone already exists; object and row deletion are idempotent.
    await this.files.purge(this.scope(record, tenantId));
    await this.repo.purgeRows(tenantId, workspaceId, id);
  }
}
