import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { EnvService } from "@corely/config";
import { PrismaService, getPrismaClient } from "@corely/data";
import { CRM_TABULAR_DOCUMENT_PREFIX } from "@corely/domain";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import type {
  CrmTabularDocumentScope,
  CrmTabularDocumentsPort,
} from "../../application/ports/crm-tabular-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

@Injectable()
export class CrmTabularDocumentsAdapter implements CrmTabularDocumentsPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly originals: PrivateEmailOriginalsAdapter,
    @Inject(GcsObjectStorageAdapter) private readonly storage: GcsObjectStorageAdapter,
    private readonly env: EnvService
  ) {}
  private owner(scope: CrmTabularDocumentScope) {
    return { tenantId: scope.tenantId, workspaceId: scope.workspaceId, id: scope.jobId };
  }
  private root(scope: CrmTabularDocumentScope) {
    const prefix = this.env.STORAGE_KEY_PREFIX ? this.env.STORAGE_KEY_PREFIX + "/" : "";
    return (
      prefix +
      "tenant/" +
      scope.tenantId +
      "/workspaces/" +
      scope.workspaceId +
      "/crm-tabular/" +
      scope.jobId +
      "/"
    );
  }
  async write(
    scope: CrmTabularDocumentScope,
    kind: "source" | "errors" | "export",
    input: { fileName: string; bytes: Buffer },
    tx: TransactionContext
  ) {
    if (!input.bytes.length || input.bytes.length > 2 * 1024 * 1024) {
      throw new ValidationError("Tabular artifacts must be nonempty and at most 2 MB");
    }
    const checksum = createHash("sha256").update(input.bytes).digest("hex");
    // Export retries may reproduce identical bytes after an older document was archived.
    const revision = kind === "export" ? "-" + randomUUID() : "";
    const id = CRM_TABULAR_DOCUMENT_PREFIX + scope.jobId + "-" + kind + "-" + checksum + revision;
    const client = getPrismaClient(this.prisma, tx);
    const existing = await client.file.findFirst({
      where: {
        tenantId: scope.tenantId,
        documentId: id,
        isPublic: false,
        objectKey: { startsWith: this.root(scope) },
        document: { archivedAt: null },
      },
    });
    if (existing) {
      return id;
    }
    const owner = this.owner(scope);
    const staged = await this.originals.stage(
      owner,
      { filename: input.fileName, contentType: "text/csv; charset=utf-8", bytes: input.bytes },
      "crm-tabular"
    );
    await this.originals.register(owner, staged, tx, id);
    return id;
  }
  async read(scope: CrmTabularDocumentScope, documentId: string) {
    if (!documentId.startsWith(CRM_TABULAR_DOCUMENT_PREFIX + scope.jobId + "-")) {
      return null;
    }
    const file = await this.prisma.file.findFirst({
      where: {
        tenantId: scope.tenantId,
        documentId,
        isPublic: false,
        kind: "ORIGINAL",
        objectKey: { startsWith: this.root(scope) },
        document: { archivedAt: null, status: "READY" },
      },
      select: { objectKey: true },
    });
    return file
      ? this.storage.getObject({
          tenantId: scope.tenantId,
          objectKey: file.objectKey,
          maxBytes: 2 * 1024 * 1024,
        })
      : null;
  }
  async purge(scope: CrmTabularDocumentScope) {
    // Deletion includes staged objects left by rolled-back registration. Repeated deletion is safe.
    await this.storage.deleteObjectsByPrefix({
      tenantId: scope.tenantId,
      prefix: this.root(scope),
    });
    await this.prisma.document.updateMany({
      where: {
        tenantId: scope.tenantId,
        id: { startsWith: CRM_TABULAR_DOCUMENT_PREFIX + scope.jobId + "-" },
        files: {
          some: {
            tenantId: scope.tenantId,
            isPublic: false,
            objectKey: { startsWith: this.root(scope) },
          },
        },
      },
      data: { archivedAt: new Date(), updatedAt: new Date() },
    });
  }
}
