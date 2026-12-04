import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { PrismaService, getPrismaClient } from "@corely/data";
import { CRM_NOTE_DOCUMENT_PREFIX } from "@corely/domain";
import type { ObjectStoragePort, TransactionContext } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import type { CrmNoteAttachment } from "@corely/contracts";
import type {
  CrmNoteDocumentsPort,
  CrmNoteDocumentScope,
} from "../../application/ports/crm-note-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

@Injectable()
export class CrmNoteDocumentsAdapter implements CrmNoteDocumentsPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly originals: PrivateEmailOriginalsAdapter,
    @Inject(GcsObjectStorageAdapter) private readonly storage: ObjectStoragePort,
    private readonly env: EnvService
  ) {}
  async upload(
    scope: CrmNoteDocumentScope,
    input: {
      fileName: string;
      contentType: CrmNoteAttachment["contentType"];
      bytes: Buffer;
    },
    tx: TransactionContext
  ): Promise<CrmNoteAttachment> {
    const id = CRM_NOTE_DOCUMENT_PREFIX + randomUUID();
    const owner = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      id: scope.activityId,
    };
    const staged = await this.originals.stage(
      owner,
      { ...input, filename: input.fileName },
      "crm-note-attachments"
    );
    await this.originals.register(owner, staged, tx, id);
    return {
      id,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: staged.sizeBytes,
      metadata: { workspaceId: scope.workspaceId, createdAt: new Date().toISOString() },
    };
  }
  async archive(scope: CrmNoteDocumentScope, documentId: string, tx: TransactionContext) {
    if (!documentId.startsWith(CRM_NOTE_DOCUMENT_PREFIX)) {
      return false;
    }
    const prefix = this.env.STORAGE_KEY_PREFIX ? this.env.STORAGE_KEY_PREFIX + "/" : "";
    const root = `${prefix}tenant/${scope.tenantId}/workspaces/${scope.workspaceId}/crm-note-attachments/${scope.activityId}/`;
    const client = getPrismaClient(this.prisma, tx);
    const file = await client.file.findFirst({
      where: {
        tenantId: scope.tenantId,
        documentId,
        isPublic: false,
        objectKey: { startsWith: root },
        document: { archivedAt: null },
      },
      select: { id: true },
    });
    if (!file) {
      return false;
    }
    await client.document.updateMany({
      where: { id: documentId, tenantId: scope.tenantId, archivedAt: null },
      data: { archivedAt: new Date(), updatedAt: new Date() },
    });
    return true;
  }
  async download(scope: CrmNoteDocumentScope, documentId: string) {
    if (!documentId.startsWith(CRM_NOTE_DOCUMENT_PREFIX)) {
      return null;
    }
    const prefix = this.env.STORAGE_KEY_PREFIX ? this.env.STORAGE_KEY_PREFIX + "/" : "";
    const root = `${prefix}tenant/${scope.tenantId}/workspaces/${scope.workspaceId}/crm-note-attachments/${scope.activityId}/`;
    const file = await this.prisma.file.findFirst({
      where: {
        tenantId: scope.tenantId,
        documentId,
        kind: "ORIGINAL",
        isPublic: false,
        objectKey: { startsWith: root },
        document: { archivedAt: null, status: "READY" },
      },
      select: { objectKey: true },
    });
    return file
      ? this.storage.getObject({
          tenantId: scope.tenantId,
          objectKey: file.objectKey,
          maxBytes: 5 * 1024 * 1024,
        })
      : null;
  }
}
