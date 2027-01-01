import { createHash } from "node:crypto";
import type { FinanceDocumentTarget } from "@corely/contracts";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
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

import type {
  FinanceOriginalsPort,
  FinanceOriginalScope,
  FinanceOriginalSource,
} from "../../application/ports/finance-originals.port";

const originalId = ({ kind, id }: FinanceOriginalSource) =>
  (kind === "VENDOR_BILL" ? VENDOR_BILL_DOCUMENT_PREFIX : EXPENSE_RECEIPT_DOCUMENT_PREFIX) + id;
const linkedId = (scope: FinanceOriginalScope, id: string) =>
  "finance-original-" +
  createHash("sha256")
    .update(JSON.stringify([scope.tenantId, scope.workspaceId, id]))
    .digest("hex");
const expenseOriginal = (id: string) => "company-expense:" + id;
const originalAlias = (target: Parameters<FinanceOriginalsPort["link"]>[2]) => {
  switch (target.kind) {
    case "EXPENSE":
      return expenseOriginal(target.id);
    case "CLAIM":
      return "claim:" + target.id;
    case "RECEIPT":
      return originalId({ kind: "RECEIPT_DRAFT", id: target.id });
    case "VENDOR_BILL":
      return originalId({ kind: "VENDOR_BILL", id: target.id });
  }
};

type OriginalOwner = { tenantId: string; workspaceId: string; id: string };

@Injectable()
export class PrivateEmailOriginalsAdapter implements FinanceOriginalsPort {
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

  private async findPrivateFile(
    scope: FinanceOriginalScope,
    documentId: string,
    tx?: TransactionContext,
    followLink = true
  ) {
    const client = getPrismaClient(this.prisma, tx);
    const link = followLink
      ? await client.documentLink.findUnique({ where: { id: linkedId(scope, documentId) } })
      : null;
    const prefix = this.env.STORAGE_KEY_PREFIX ? this.env.STORAGE_KEY_PREFIX + "/" : "";
    const workspacePath =
      prefix + "tenant/" + scope.tenantId + "/workspaces/" + scope.workspaceId + "/";
    return client.file.findFirst({
      where: {
        tenantId: scope.tenantId,
        documentId: link?.documentId ?? documentId,
        kind: "ORIGINAL",
        isPublic: false,
        objectKey: { startsWith: workspacePath },
        document: { archivedAt: null },
      },
      select: {
        objectKey: true,
        contentType: true,
        storageProvider: true,
        bucket: true,
        sizeBytes: true,
        documentId: true,
        document: { select: { title: true, status: true } },
      },
    });
  }

  async describe(
    scope: FinanceOriginalScope,
    source: FinanceOriginalSource,
    tx?: TransactionContext
  ) {
    const file = await this.findPrivateFile(scope, originalId(source), tx, false);
    const sha256 = file?.objectKey.split("/").at(-1);
    if (
      !file?.contentType ||
      !file.sizeBytes ||
      !file.document.title ||
      !sha256 ||
      !/^[a-f0-9]{64}$/.test(sha256)
    ) {
      return null;
    }
    return {
      filename: file.document.title,
      mediaType: file.contentType,
      sizeBytes: file.sizeBytes,
      sha256,
    };
  }

  downloadSource(scope: FinanceOriginalScope, source: FinanceOriginalSource) {
    return this.downloadUrl({ ...scope, id: source.id }, originalId(source));
  }

  downloadExpense(scope: FinanceOriginalScope, id: string) {
    return this.downloadUrl({ ...scope, id }, expenseOriginal(id));
  }

  async sourceForTarget(
    scope: FinanceOriginalScope,
    target: FinanceDocumentTarget,
    tx?: TransactionContext
  ) {
    const file = await this.findPrivateFile(
      scope,
      originalAlias({ kind: target.kind, id: target.id }),
      tx
    );
    if (file?.documentId.startsWith(VENDOR_BILL_DOCUMENT_PREFIX)) {
      return {
        kind: "VENDOR_BILL",
        id: file.documentId.slice(VENDOR_BILL_DOCUMENT_PREFIX.length),
      } as const;
    }
    if (file?.documentId.startsWith(EXPENSE_RECEIPT_DOCUMENT_PREFIX)) {
      return {
        kind: "RECEIPT_DRAFT",
        id: file.documentId.slice(EXPENSE_RECEIPT_DOCUMENT_PREFIX.length),
      } as const;
    }
    return null;
  }

  async link(
    scope: FinanceOriginalScope,
    source: FinanceOriginalSource,
    target: Parameters<FinanceOriginalsPort["link"]>[2],
    tx: TransactionContext
  ) {
    const file = await this.findPrivateFile(scope, originalId(source), tx, false);
    if (!file) {
      throw new Error("The private finance original is unavailable");
    }
    const targetId = originalAlias(target);
    await getPrismaClient(this.prisma, tx).documentLink.create({
      data: {
        id: linkedId(scope, targetId),
        tenantId: scope.tenantId,
        documentId: file.documentId,
        entityType: "OTHER",
        entityId: linkedId(scope, targetId),
      },
    });
  }

  private storageFor(file: { storageProvider: string; bucket: string }) {
    return this.fileStorage?.forFile(file) ?? this.storage;
  }

  async hasRegisteredOriginal(owner: OriginalOwner, documentId: string, tx: TransactionContext) {
    const file = await this.findPrivateFile(owner, documentId, tx);
    return file?.document.status === "READY";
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
