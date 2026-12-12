import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { CrmExportQuery } from "@corely/contracts";
import {
  UNIT_OF_WORK,
  ConflictError,
  ValidationError,
  NotFoundError,
  ExternalServiceError,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CRM_TABULAR_DOCUMENTS, type CrmTabularDocumentsPort } from "../../../documents/public";
import {
  CRM_EXPORT_REPOSITORY,
  type CrmExportRepository,
} from "../ports/crm-export-repository.port";
import { CrmExportService, exportDocumentScope } from "./crm-export.service";
import { CrmExportAccessService } from "./crm-export-access.service";
import { CrmExportQueryService } from "./crm-export-query.service";
import { stableDigest } from "../../../../shared/utils/stable-digest";

@Injectable()
export class CrmExportDownloadService {
  constructor(
    @Inject(CRM_EXPORT_REPOSITORY) private readonly repo: CrmExportRepository,
    @Inject(CRM_TABULAR_DOCUMENTS) private readonly files: CrmTabularDocumentsPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly exports: CrmExportService,
    private readonly access: CrmExportAccessService,
    private readonly queries: CrmExportQueryService
  ) {}
  async download(id: string, ctx: UseCaseContext) {
    const record = await this.exports.load(id, ctx);
    this.exports.assertActive(record);
    if (record.job.status !== "COMPLETED") {
      throw new ConflictError("This export is not ready to download");
    }
    const delivery = { workspaceId: record.workspaceId, jobId: id, version: record.job.version };
    if (!record.job.query || !record.resolvedQuery) {
      throw new ConflictError("Export query is unavailable");
    }
    let resolved: CrmExportQuery;
    try {
      resolved = await this.queries.resolve(record.job.query, ctx);
    } catch (error) {
      if (!(error instanceof ConflictError || error instanceof NotFoundError)) {
        throw error;
      }
      await this.exports.block(ctx.tenantId, delivery, "QUERY_CHANGED");
      throw new ConflictError("The saved view changed; create another export");
    }
    const snapshot = await this.queries.snapshot(resolved, ctx).catch(async (error: unknown) => {
      if (
        !(
          error instanceof ConflictError ||
          error instanceof ValidationError ||
          error instanceof NotFoundError
        )
      ) {
        throw error;
      }
      await this.exports.block(ctx.tenantId, delivery, "RECORDS_CHANGED");
      throw new ConflictError("Records changed; retry the export before downloading");
    });
    if (
      stableDigest(resolved) !== stableDigest(record.resolvedQuery) ||
      snapshot.fingerprint !== record.dataFingerprint
    ) {
      await this.exports.block(ctx.tenantId, delivery, "RECORDS_CHANGED");
      throw new ConflictError("Records changed; retry the export before downloading");
    }
    let bytes: Buffer | null;
    try {
      bytes = record.documentId
        ? await this.files.read(exportDocumentScope(ctx.tenantId, record), record.documentId)
        : null;
    } catch {
      throw new ExternalServiceError(
        "Export file is temporarily unavailable; try downloading again"
      );
    }
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== record.artifactFingerprint) {
      await this.exports.block(ctx.tenantId, delivery, "FILE_UNAVAILABLE");
      throw new NotFoundError("Export file is unavailable; retry the export");
    }
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lock(ctx.tenantId, record.workspaceId, id, tx);
      const current = await this.repo.get(ctx.tenantId, record.workspaceId, id, tx);
      if (!current || current.userId !== ctx.userId) {
        throw new NotFoundError("Export not found");
      }
      this.exports.assertActive(current);
      if (current.job.version !== record.job.version || current.job.status !== "COMPLETED") {
        throw new ConflictError("Export changed before download; reload and retry");
      }
      await this.access.assert(ctx, current.job.query ?? current.job.object, tx);
      await this.exports.fact("downloaded", ctx.tenantId, current, tx);
    });
    return { bytes, fileName: "crm-" + record.job.object.toLowerCase() + "-export.csv" };
  }
}
