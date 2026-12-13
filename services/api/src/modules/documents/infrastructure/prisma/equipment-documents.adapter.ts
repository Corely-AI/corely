import { Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { getPrismaClient, PrismaService } from "@corely/data";
import { EQUIPMENT_DOCUMENT_PREFIX } from "@corely/domain";
import type { ObjectStoragePort, TransactionContext } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import type { EquipmentDocument } from "@corely/contracts";
import type {
  EquipmentDocumentScope,
  EquipmentDocumentsPort,
} from "../../application/ports/equipment-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

const contextPath = "equipment-documents";

@Injectable()
export class EquipmentDocumentsAdapter implements EquipmentDocumentsPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly originals: PrivateEmailOriginalsAdapter,
    @Inject(GcsObjectStorageAdapter)
    private readonly storage: ObjectStoragePort &
      Pick<GcsObjectStorageAdapter, "deleteObjectsByPrefix">,
    private readonly env: EnvService
  ) {}

  async upload(
    scope: EquipmentDocumentScope,
    uploadId: string,
    input: { filename: string; contentType: EquipmentDocument["contentType"]; bytes: Buffer },
    tx: TransactionContext
  ): Promise<EquipmentDocument> {
    const documentId = EQUIPMENT_DOCUMENT_PREFIX + uploadId;
    const owner = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      id: `${scope.equipmentId}/${uploadId}`,
    };
    const staged = await this.originals.stage(owner, input, contextPath);
    await this.originals.register(owner, staged, tx, documentId);
    return {
      documentId,
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: staged.sizeBytes,
      createdAt: new Date().toISOString(),
    };
  }

  async discardUnregistered(scope: EquipmentDocumentScope, uploadId: string): Promise<void> {
    // A caller can see a commit error even when the database kept the document.
    const committed = await this.prisma.document.findFirst({
      where: { id: EQUIPMENT_DOCUMENT_PREFIX + uploadId, tenantId: scope.tenantId },
      select: { id: true },
    });
    if (!committed) {
      await this.storage.deleteObjectsByPrefix({
        tenantId: scope.tenantId,
        prefix: `${this.root(scope)}${uploadId}/`,
      });
    }
  }

  private root(scope: EquipmentDocumentScope) {
    const prefix = this.env.STORAGE_KEY_PREFIX ? this.env.STORAGE_KEY_PREFIX + "/" : "";
    return `${prefix}tenant/${scope.tenantId}/workspaces/${scope.workspaceId}/${contextPath}/${scope.equipmentId}/`;
  }

  private where(scope: EquipmentDocumentScope, documentId: string) {
    return {
      tenantId: scope.tenantId,
      documentId,
      kind: "ORIGINAL" as const,
      isPublic: false,
      objectKey: { startsWith: this.root(scope) },
      document: { archivedAt: null },
    };
  }

  async download(scope: EquipmentDocumentScope, documentId: string) {
    if (!documentId.startsWith(EQUIPMENT_DOCUMENT_PREFIX)) {
      return null;
    }
    const file = await this.prisma.file.findFirst({
      where: this.where(scope, documentId),
      select: { objectKey: true },
    });
    return file
      ? this.storage.getObject({ tenantId: scope.tenantId, objectKey: file.objectKey })
      : null;
  }

  async remove(scope: EquipmentDocumentScope, documentId: string, tx: TransactionContext) {
    if (!documentId.startsWith(EQUIPMENT_DOCUMENT_PREFIX)) {
      return;
    }
    const client = getPrismaClient(this.prisma, tx);
    const file = await client.file.findFirst({
      where: this.where(scope, documentId),
      select: { documentId: true },
    });
    if (file) {
      await client.document.updateMany({
        where: { id: documentId, tenantId: scope.tenantId },
        data: { archivedAt: new Date() },
      });
    }
  }
}
