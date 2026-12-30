import { createHash } from "node:crypto";
import { Inject, Injectable, type FactoryProvider } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { ObjectStoragePort, TransactionContext } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import {
  FINANCE_OBJECT_STORAGE,
  FINANCE_PRIVATE_ORIGINALS,
  type DocumentObjectStorage,
} from "../../../../shared/infrastructure/document-object-storage";
import { InvoicePdfStorage } from "../../../../shared/infrastructure/invoice-pdf-storage.module";
import type { StagedVendorBillDocument } from "../../application/ports/vendor-bill-documents.port";

type OriginalOwner = { tenantId: string; workspaceId: string; id: string };

@Injectable()
export class PrivateEmailOriginalsAdapter {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(GcsObjectStorageAdapter)
    private readonly storage: ObjectStoragePort &
      Partial<Pick<GcsObjectStorageAdapter, "deleteObjectsByPrefix">>,
    private readonly env: EnvService,
    private readonly fileStorage?: InvoicePdfStorage
  ) {}

  async stage(
    owner: OriginalOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    kind: string,
    attemptId?: string
  ): Promise<StagedVendorBillDocument> {
    const checksum = createHash("sha256").update(input.bytes).digest("hex");
    const objectKey = this.directory(owner, kind) + (attemptId ? `${attemptId}/` : "") + checksum;
    await this.storage.putObject({
      tenantId: owner.tenantId,
      objectKey,
      contentType: input.contentType,
      bytes: input.bytes,
    });
    return {
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: input.bytes.length,
      objectKey,
    };
  }

  directory(owner: OriginalOwner, kind: string): string {
    const prefix = this.env.STORAGE_KEY_PREFIX ? `${this.env.STORAGE_KEY_PREFIX}/` : "";
    return `${prefix}tenant/${owner.tenantId}/workspaces/${owner.workspaceId}/${kind}/${owner.id}/`;
  }

  async discardUnregisteredAttempt(owner: OriginalOwner, kind: string, attemptId: string) {
    const prefix = `${this.directory(owner, kind)}${attemptId}/`;
    const registered = await this.prisma.file.findFirst({
      where: { tenantId: owner.tenantId, objectKey: { startsWith: prefix } },
      select: { id: true },
    });
    if (!registered) {
      if (!this.storage.deleteObjectsByPrefix) {
        throw new Error("This storage provider cannot clean up staged attachments");
      }
      await this.storage.deleteObjectsByPrefix({ tenantId: owner.tenantId, prefix });
    }
  }

  async register(
    owner: OriginalOwner,
    document: StagedVendorBillDocument,
    tx: TransactionContext,
    id: string
  ) {
    const now = new Date();
    await getPrismaClient(this.prisma, tx).document.create({
      data: {
        id,
        tenantId: owner.tenantId,
        type: "UPLOAD",
        status: "READY",
        title: document.filename,
        createdAt: now,
        updatedAt: now,
        files: {
          create: {
            id: `${id}-original`,
            tenantId: owner.tenantId,
            kind: "ORIGINAL",
            storageProvider: this.storage.provider(),
            bucket: this.storage.bucket(),
            objectKey: document.objectKey,
            isPublic: false,
            contentType: document.contentType,
            sizeBytes: document.sizeBytes,
            sha256: document.objectKey.split("/").at(-1),
            createdAt: now,
          },
        },
      },
    });
  }

  private findPrivateFile(owner: OriginalOwner, documentId: string) {
    return this.prisma.file.findFirst({
      where: {
        tenantId: owner.tenantId,
        documentId,
        kind: "ORIGINAL",
        isPublic: false,
        document: { archivedAt: null },
      },
      select: { objectKey: true, contentType: true, storageProvider: true, bucket: true },
    });
  }

  private storageFor(file: { storageProvider: string; bucket: string }) {
    return this.fileStorage?.forFile(file) ?? this.storage;
  }

  async read(owner: OriginalOwner, documentId: string) {
    const file = await this.findPrivateFile(owner, documentId);
    return file
      ? this.storageFor(file).getObject({ tenantId: owner.tenantId, objectKey: file.objectKey })
      : null;
  }

  async readWithType(owner: OriginalOwner, documentId: string, maxBytes: number) {
    const file = await this.findPrivateFile(owner, documentId);
    if (!file?.contentType) {
      return null;
    }
    return {
      contentType: file.contentType,
      bytes: await this.storageFor(file).getObject({
        tenantId: owner.tenantId,
        objectKey: file.objectKey,
        maxBytes,
      }),
    };
  }

  async downloadUrl(owner: OriginalOwner, documentId: string) {
    const file = await this.findPrivateFile(owner, documentId);
    if (!file) {
      return null;
    }
    return this.storageFor(file).createSignedDownloadUrl({
      tenantId: owner.tenantId,
      objectKey: file.objectKey,
      expiresInSeconds: 120,
    });
  }
}

export const financePrivateOriginalsProvider: FactoryProvider<PrivateEmailOriginalsAdapter> = {
  provide: FINANCE_PRIVATE_ORIGINALS,
  useFactory: (
    prisma: PrismaService,
    storage: DocumentObjectStorage,
    env: EnvService,
    fileStorage: InvoicePdfStorage
  ) => new PrivateEmailOriginalsAdapter(prisma, storage, env, fileStorage),
  inject: [PrismaService, FINANCE_OBJECT_STORAGE, EnvService, InvoicePdfStorage],
};
