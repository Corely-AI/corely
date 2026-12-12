import { Inject, Injectable, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { CRM_EXPORT_MAX_BYTES, type CrmExportDelivery } from "@corely/contracts";
import {
  UNIT_OF_WORK,
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { CRM_TABULAR_DOCUMENTS, type CrmTabularDocumentsPort } from "../../../documents/public";
import {
  CRM_EXPORT_REPOSITORY,
  type CrmExportRepository,
} from "../ports/crm-export-repository.port";
import { CrmExportService, exportExpired, exportDocumentScope } from "./crm-export.service";
import { CrmExportAccessService } from "./crm-export-access.service";
import { CrmExportQueryService } from "./crm-export-query.service";
import { CrmExportLimitError } from "../../domain/crm-export-error";
import { serializeSafeCsv } from "../../../../shared/utils/safe-csv";
import { stableDigest } from "../../../../shared/utils/stable-digest";

@Injectable()
export class CrmExportRunnerService {
  constructor(
    @Inject(CRM_EXPORT_REPOSITORY) private readonly repo: CrmExportRepository,
    @Inject(CRM_TABULAR_DOCUMENTS) private readonly files: CrmTabularDocumentsPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly exports: CrmExportService,
    private readonly access: CrmExportAccessService,
    private readonly queries: CrmExportQueryService
  ) {}
  async run(tenantId: string, delivery: CrmExportDelivery) {
    try {
      const expirationNeeded = await this.uow.withinTransaction(async (tx) => {
        await this.repo.lock(tenantId, delivery.workspaceId, delivery.jobId, tx);
        const record = await this.repo.get(tenantId, delivery.workspaceId, delivery.jobId, tx);
        if (!record || record.job.version !== delivery.version || record.job.status !== "QUEUED") {
          return false;
        }
        if (exportExpired(record)) {
          return true;
        }
        if (!record.job.query || !record.resolvedQuery) {
          throw new ValidationError("Export query is unavailable");
        }
        const actor = { tenantId, workspaceId: record.workspaceId, userId: record.userId };
        await this.access.assert(actor, record.job.query, tx);
        const resolved = await this.queries.resolve(record.job.query, actor);
        if (stableDigest(resolved) !== stableDigest(record.resolvedQuery)) {
          throw new ConflictError("Export query changed");
        }
        const snapshot = await this.queries.snapshot(resolved, actor);
        const bytes = Buffer.from(
          serializeSafeCsv([resolved.fields, ...snapshot.rows.map((row) => row.cells)]),
          "utf8"
        );
        if (bytes.length > CRM_EXPORT_MAX_BYTES) {
          throw new CrmExportLimitError();
        }
        if (exportExpired(record)) {
          return true;
        }
        await this.access.assert(actor, record.job.query, tx);
        // Only a queued generation can reach this lock. Drop artifacts from failed earlier attempts.
        await this.files.purge(exportDocumentScope(tenantId, record));
        record.documentId = await this.files.write(
          exportDocumentScope(tenantId, record),
          "export",
          {
            fileName: "crm-" + record.job.object.toLowerCase() + "-export.csv",
            bytes,
          },
          tx
        );
        await this.access.assert(actor, record.job.query, tx);
        record.dataFingerprint = snapshot.fingerprint;
        record.artifactFingerprint = createHash("sha256").update(bytes).digest("hex");
        record.job.status = "COMPLETED";
        record.job.canDownload = true;
        record.job.rowCount = snapshot.rows.length;
        record.job.byteCount = bytes.length;
        record.job.reason = null;
        record.job.updatedAt = new Date().toISOString();
        await this.repo.save(tenantId, record, tx);
        await this.exports.fact("completed", tenantId, record, tx);
        return false;
      });
      if (expirationNeeded) {
        await this.exports.expire(tenantId, delivery.workspaceId, delivery.jobId);
      }
    } catch (error) {
      if (
        error instanceof ForbiddenError ||
        error instanceof ForbiddenException ||
        error instanceof UnauthorizedException
      ) {
        await this.exports.block(tenantId, delivery, "ACCESS");
      } else if (error instanceof CrmExportLimitError) {
        await this.exports.block(tenantId, delivery, "LIMIT");
      } else if (
        error instanceof ValidationError ||
        error instanceof ConflictError ||
        error instanceof NotFoundError
      ) {
        await this.exports.block(tenantId, delivery, "QUERY_CHANGED");
      } else {
        // Storage/outbox failures roll the job transaction back; the registered delivery retries.
        throw error;
      }
    }
  }
}
