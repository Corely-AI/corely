import { isPersonnelDocumentId } from "../../../../../../documents/public";
import { NotFoundError } from "@corely/domain";
import { PrismaService } from "@corely/data";
import { Injectable, Inject } from "@nestjs/common";
import type { DocumentsPort } from "../../ports/documents.port";
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from "@corely/kernel";

@Injectable()
export class DocumentsPortAdapter implements DocumentsPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort
  ) {}

  async getAudioBuffer(params: {
    tenantId: string;
    documentId: string;
  }): Promise<{ buffer: Buffer; contentType: string }> {
    if (isPersonnelDocumentId(params.documentId)) {
      throw new NotFoundError("Document not found", { code: "Issues:DocumentNotFound" });
    }
    const document = await this.prisma.document.findUnique({
      where: { id: params.documentId, tenantId: params.tenantId },
    });

    if (!document) {
      throw new NotFoundError("Document not found", { code: "Issues:DocumentNotFound" });
    }

    const file =
      (await this.prisma.file.findFirst({
        where: { tenantId: params.tenantId, documentId: params.documentId, kind: "ORIGINAL" },
      })) ??
      (await this.prisma.file.findFirst({
        where: { tenantId: params.tenantId, documentId: params.documentId },
      }));

    if (!file) {
      throw new NotFoundError("File not found", { code: "Issues:DocumentNotFound" });
    }

    const buffer = await this.storage.getObject({
      tenantId: params.tenantId,
      objectKey: file.objectKey,
    });
    return { buffer, contentType: file.contentType ?? "application/octet-stream" };
  }
}
