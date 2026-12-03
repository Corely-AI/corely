import { Inject, Injectable, ForbiddenException } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { CrmImportBatch, CrmImportCountsSchema } from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ValidationError,
  NotFoundError,
  ForbiddenError,
  ObjectReadLimitError,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CRM_TABULAR_DOCUMENTS, type CrmTabularDocumentsPort } from "../../../documents/public";
import {
  CRM_IMPORT_REPOSITORY,
  type CrmImportRepository,
  type CrmImportRecord,
  type CrmImportRowRecord,
} from "../ports/crm-import-repository.port";
import { CrmImportService } from "./crm-import.service";
import { CrmImportAccessService } from "./crm-import-access.service";
import { CrmImportRowsService } from "./crm-import-rows.service";
import { parseCrmCsv, type CsvTable } from "../../domain/crm-csv";
import { importDuplicateIndexes } from "../../domain/crm-import-duplicates";
import { serializeSafeCsv } from "../../../shared/infrastructure/csv/safe-csv";
import { stableDigest } from "../../../../shared/utils/stable-digest";

const BATCH_SIZE = 25;
const forbidden = (error: unknown) =>
  error instanceof ForbiddenError || error instanceof ForbiddenException;
const expected = (error: unknown) =>
  error instanceof ValidationError ||
  error instanceof ConflictError ||
  error instanceof NotFoundError;
const isExpired = (record: CrmImportRecord) =>
  new Date(record.job.expiresAt).getTime() <= Date.now();
@Injectable()
export class CrmImportRunnerService {
  constructor(
    @Inject(CRM_IMPORT_REPOSITORY) private readonly repo: CrmImportRepository,
    @Inject(CRM_TABULAR_DOCUMENTS) private readonly files: CrmTabularDocumentsPort,
    private readonly imports: CrmImportService,
    private readonly access: CrmImportAccessService,
    private readonly rows: CrmImportRowsService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  private eligible(record: CrmImportRecord, batch: CrmImportBatch) {
    const statuses =
      batch.phase === "PREVIEW" ? ["PREVIEW_QUEUED", "PREVIEWING"] : ["QUEUED", "RUNNING"];
    return (
      record.job.version === batch.version &&
      record.resumePhase === batch.phase &&
      statuses.includes(record.job.status)
    );
  }
  private actor(tenantId: string, record: CrmImportRecord): UseCaseContext {
    return { tenantId, workspaceId: record.workspaceId, userId: record.userId };
  }
  private async block(tenantId: string, batch: CrmImportBatch, message: string) {
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lock(tenantId, batch.workspaceId, batch.jobId, tx);
      const record = await this.repo.get(tenantId, batch.workspaceId, batch.jobId, tx);
      if (!record || !this.eligible(record, batch) || isExpired(record)) {
        return;
      }
      record.job.status = "BLOCKED";
      record.job.error = message;
      record.job.updatedAt = new Date().toISOString();
      await this.repo.save(tenantId, record, tx);
    });
  }
  async run(tenantId: string, batch: CrmImportBatch) {
    let record = await this.repo.get(tenantId, batch.workspaceId, batch.jobId);
    if (!record) {
      return;
    }
    if (isExpired(record)) {
      await this.imports.expire(tenantId, batch.workspaceId, batch.jobId);
      return;
    }
    if (!this.eligible(record, batch)) {
      return;
    }
    const end = Math.min(record.job.counts.total, batch.start + BATCH_SIZE);
    if (
      record.cursor < batch.start ||
      record.cursor > end ||
      (record.cursor === end && end < record.job.counts.total)
    ) {
      return;
    }
    const actor = this.actor(tenantId, record);
    try {
      await this.access.assert(actor, record.job.destination);
      let bytes: Buffer | null;
      try {
        bytes = record.sourceDocumentId
          ? await this.files.read(
              { tenantId, workspaceId: record.workspaceId, jobId: record.job.id },
              record.sourceDocumentId
            )
          : null;
      } catch (error) {
        if (!(error instanceof ObjectReadLimitError)) {
          throw error;
        }
        await this.block(tenantId, batch, "The source file exceeds its limit; upload another file");
        return;
      }
      if (!bytes || createHash("sha256").update(bytes).digest("hex") !== record.sourceHash) {
        await this.block(
          tenantId,
          batch,
          "The source file is unavailable or changed; upload another file"
        );
        return;
      }
      let table: CsvTable;
      try {
        table = parseCrmCsv(bytes, record.job.delimiter);
      } catch {
        await this.block(tenantId, batch, "The source file cannot be read; upload another file");
        return;
      }
      const duplicates = importDuplicateIndexes(record.job.mapping!, table.rows);
      while (record.cursor < end) {
        await this.access.assert(actor, record.job.destination);
        const index = record.cursor;
        let plan: CrmImportRowRecord;
        if (batch.phase === "PREVIEW") {
          plan = await this.rows.prepare(
            record,
            index,
            table.rows[index],
            duplicates.has(index),
            actor
          );
        } else {
          const saved = (
            await this.repo.rows(tenantId, batch.workspaceId, batch.jobId, batch.version, index, 1)
          )[0];
          if (!saved) {
            throw new Error("Missing confirmed import row");
          }
          plan = saved;
        }
        let failure: unknown;
        if (batch.phase === "APPLY" && ["CREATE", "UPDATE"].includes(plan.row.action)) {
          const fresh = await this.rows.prepare(
            record,
            index,
            table.rows[index],
            duplicates.has(index),
            actor
          );
          if (fresh.planHash !== plan.planHash) {
            failure = new ConflictError(
              "Record or field definitions changed after preview; import this row again"
            );
          }
        }
        const key = JSON.stringify([
          "crm.import.row",
          tenantId,
          batch.workspaceId,
          batch.jobId,
          batch.version,
          batch.phase,
          index,
        ]);
        const fingerprint = stableDigest([batch.phase, index, plan.planHash]);
        try {
          if (failure) {
            throw failure;
          }
          await this.commands.runTransactional(
            key,
            async (tx) => this.processRow(record!, batch, plan, actor, tx),
            fingerprint
          );
        } catch (error) {
          if (!expected(error)) {
            throw error;
          }
          await this.commands.runTransactional(
            key,
            async (tx) => this.processRow(record!, batch, plan, actor, tx, error as Error),
            fingerprint
          );
        }
        const latest = await this.repo.get(tenantId, batch.workspaceId, batch.jobId);
        if (!latest || !this.eligible(latest, batch)) {
          return;
        }
        if (isExpired(latest)) {
          await this.imports.expire(tenantId, batch.workspaceId, batch.jobId);
          return;
        }
        if (latest.cursor <= index) {
          return;
        }
        record = latest;
      }
      if (record.cursor === record.job.counts.total) {
        await this.finalize(record, batch, actor, table);
      }
    } catch (error) {
      if (forbidden(error)) {
        await this.block(
          tenantId,
          batch,
          "Current import access is required; restore access before resuming"
        );
        return;
      }
      throw error;
    }
  }
  private async processRow(
    snapshot: CrmImportRecord,
    batch: CrmImportBatch,
    plan: CrmImportRowRecord,
    actor: UseCaseContext,
    tx: TransactionContext,
    failure?: Error
  ) {
    await this.repo.lock(actor.tenantId, batch.workspaceId, batch.jobId, tx);
    const record = await this.repo.get(actor.tenantId, batch.workspaceId, batch.jobId, tx);
    if (
      !record ||
      !this.eligible(record, batch) ||
      record.cursor !== plan.row.index ||
      isExpired(record)
    ) {
      return false;
    }
    await this.access.assert(actor, record.job.destination, tx);
    const row = { ...plan.row, errors: [...plan.row.errors] };
    if (batch.phase === "APPLY") {
      if (failure) {
        row.status = "ERROR";
        row.errors.push({ field: "record", message: failure.message.slice(0, 300) });
      } else if (row.action === "ERROR") {
        row.status = "ERROR";
      } else if (row.action === "SKIP") {
        row.status = "SKIPPED";
      } else {
        const rowKey = JSON.stringify([batch.jobId, batch.version, row.index]);
        row.recordId = await this.rows.apply(snapshot, plan, rowKey, { ...actor, transaction: tx });
        row.status = row.action === "CREATE" ? "CREATED" : "UPDATED";
        const payload = {
          workspaceId: batch.workspaceId,
          jobId: batch.jobId,
          index: row.index,
          destination: record.job.destination,
          recordId: row.recordId,
          action: row.action,
        };
        await this.audit.log(
          {
            tenantId: actor.tenantId,
            userId: actor.userId!,
            action: "crm.import.row.applied",
            entityType: "crm.import",
            entityId: batch.jobId,
            metadata: payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId: actor.tenantId, eventType: "crm.import.row.applied", payload },
          tx
        );
      }
    }
    await this.repo.saveRow(
      actor.tenantId,
      batch.workspaceId,
      batch.jobId,
      batch.version,
      { ...plan, row },
      tx
    );
    record.cursor++;
    record.job.counts.processed = record.cursor;
    const outcome = batch.phase === "PREVIEW" ? row.action : row.status;
    if (outcome === "ERROR") {
      record.job.counts.errors++;
    } else if (outcome === "CREATE" || outcome === "CREATED") {
      record.job.counts.created++;
    } else if (outcome === "UPDATE" || outcome === "UPDATED") {
      record.job.counts.updated++;
    } else {
      record.job.counts.skipped++;
    }
    record.job.status = batch.phase === "PREVIEW" ? "PREVIEWING" : "RUNNING";
    record.job.updatedAt = new Date().toISOString();
    await this.repo.save(actor.tenantId, record, tx);
    if (
      record.cursor === Math.min(batch.start + BATCH_SIZE, record.job.counts.total) &&
      record.cursor < record.job.counts.total
    ) {
      await this.imports.enqueue(record, actor.tenantId, batch.phase, tx);
    }
    return true;
  }
  private async finalize(
    snapshot: CrmImportRecord,
    batch: CrmImportBatch,
    actor: UseCaseContext,
    table: CsvTable
  ) {
    const plans: CrmImportRowRecord[] = [];
    for (let offset = 0; offset < snapshot.job.counts.total; offset += 50) {
      plans.push(
        ...(await this.repo.rows(
          actor.tenantId,
          batch.workspaceId,
          batch.jobId,
          batch.version,
          offset,
          50
        ))
      );
    }
    if (plans.length !== snapshot.job.counts.total) {
      throw new Error("Incomplete import row ledger");
    }
    const report = [
      ["Record", ...table.headers, "Errors"],
      ...plans
        .filter(({ row }) => row.action === "ERROR" || row.status === "ERROR")
        .map(({ row }) => {
          const message = row.errors.map((error) => error.field + ": " + error.message).join("; ");
          const bounded = Buffer.from(message, "utf8").subarray(0, 300).toString("utf8");
          return [String(row.index + 1), ...table.rows[row.index], bounded];
        }),
    ];
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lock(actor.tenantId, batch.workspaceId, batch.jobId, tx);
      const record = await this.repo.get(actor.tenantId, batch.workspaceId, batch.jobId, tx);
      if (
        !record ||
        !this.eligible(record, batch) ||
        record.cursor !== record.job.counts.total ||
        isExpired(record)
      ) {
        return;
      }
      await this.access.assert(actor, record.job.destination, tx);
      record.errorDocumentId =
        report.length > 1
          ? await this.files.write(
              { tenantId: actor.tenantId, workspaceId: record.workspaceId, jobId: record.job.id },
              "errors",
              {
                fileName: "import-errors.csv",
                bytes: Buffer.from(serializeSafeCsv(report), "utf8"),
              },
              tx
            )
          : null;
      record.job.hasErrorReport = !!record.errorDocumentId;
      record.job.error = null;
      record.resumePhase = null;
      record.job.updatedAt = new Date().toISOString();
      if (batch.phase === "PREVIEW") {
        record.job.status = "READY";
        record.job.previewToken = stableDigest([
          actor.tenantId,
          record.workspaceId,
          record.userId,
          record.job.id,
          batch.version,
          record.sourceHash,
          record.job.mapping,
          plans.map((plan) => plan.planHash),
        ]);
      } else {
        record.job.status = record.job.counts.errors ? "PARTIAL" : "COMPLETED";
      }
      await this.repo.save(actor.tenantId, record, tx);
      const eventType = batch.phase === "PREVIEW" ? "crm.import.previewed" : "crm.import.completed";
      const payload = {
        workspaceId: record.workspaceId,
        jobId: record.job.id,
        counts: record.job.counts,
      };
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId!,
          action: eventType,
          entityType: "crm.import",
          entityId: record.job.id,
          metadata: payload,
        },
        tx
      );
      await this.outbox.enqueue({ tenantId: actor.tenantId, eventType, payload }, tx);
    });
  }
}
