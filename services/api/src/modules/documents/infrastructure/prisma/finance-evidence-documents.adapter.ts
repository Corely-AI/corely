import {
  FINANCE_OBJECT_STORAGE,
  FINANCE_PRIVATE_ORIGINALS,
} from "../../../../shared/infrastructure/document-object-storage";
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ExpenseClaimReceiptMediaTypeSchema, type FinanceDocumentFile } from "@corely/contracts";
import { getPrismaClient, PrismaService } from "@corely/data";
import { FINANCE_EVIDENCE_DOCUMENT_PREFIX } from "@corely/domain";
import {
  ConflictError,
  ValidationError,
  type ObjectStoragePort,
  type TransactionContext,
} from "@corely/kernel";
import { EnvService } from "@corely/config";
import {
  matchesReceiptAttachment,
  MAX_INBOUND_ATTACHMENT_BYTES,
} from "../../../../shared/inbound-email/receipt-attachment";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { InvoicePdfStorage } from "../../../../shared/infrastructure/invoice-pdf-storage.module";
import type {
  FinanceEvidenceDocumentsPort,
  FinanceEvidenceOwner,
  FinanceEvidenceScope,
} from "../../application/ports/finance-evidence-documents.port";
import type { StagedVendorBillDocument } from "../../application/ports/vendor-bill-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

const folder = "finance-evidence";
const evidenceKey = /^(?:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/)?([0-9a-f]{64})$/;
const MIME = new Set(["application/pdf", "image/jpeg", "image/png"]);

@Injectable()
export class FinanceEvidenceDocumentsAdapter implements FinanceEvidenceDocumentsPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FINANCE_PRIVATE_ORIGINALS) private readonly originals: PrivateEmailOriginalsAdapter,
    private readonly env: EnvService,
    private readonly fileStorage: InvoicePdfStorage,
    @Inject(FINANCE_OBJECT_STORAGE) private readonly storage: ObjectStoragePort
  ) {}

  async stage(
    scope: FinanceEvidenceScope,
    uploadId: string,
    input: { filename: string; contentType: string; bytes: Buffer }
  ) {
    const filename = input.filename
      .replace(/[\p{Cc}/\\]/gu, "-")
      .trim()
      .slice(0, 180);
    const media = ExpenseClaimReceiptMediaTypeSchema.safeParse(input.contentType);
    if (
      !filename ||
      !media.success ||
      input.bytes.length > MAX_INBOUND_ATTACHMENT_BYTES ||
      !matchesReceiptAttachment(media.data, input.bytes)
    ) {
      throw new ValidationError("Choose a supported PDF, PNG or JPEG as evidence");
    }
    return this.originals.stage(
      this.uploadOwner(scope, uploadId),
      { ...input, filename },
      folder,
      randomUUID()
    );
  }

  async register(
    scope: FinanceEvidenceScope,
    uploadId: string,
    staged: StagedVendorBillDocument,
    tx: TransactionContext,
    options?: { generated?: boolean }
  ) {
    const owner = this.uploadOwner(scope, uploadId);
    const key = this.attemptFor(owner, staged);
    if (!key) {
      throw new ValidationError("The staged evidence belongs to a different workspace");
    }
    const id = FINANCE_EVIDENCE_DOCUMENT_PREFIX + owner.id;
    const client = getPrismaClient(this.prisma, tx);
    await client.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    await client.document.upsert({
      where: { id },
      update: {},
      create: {
        id,
        tenantId: scope.tenantId,
        type: "UPLOAD",
        status: "READY",
        title: staged.filename,
        metadataJson: { workspaceId: scope.workspaceId },
        files: {
          create: {
            id: `${id}-original`,
            tenantId: scope.tenantId,
            kind: options?.generated ? "GENERATED" : "ORIGINAL",
            storageProvider: this.storage.provider(),
            bucket: this.storage.bucket(),
            objectKey: staged.objectKey,
            contentType: staged.contentType,
            sizeBytes: staged.sizeBytes,
            sha256: key.digest,
            isPublic: false,
          },
        },
      },
    });
    const registered = await client.file.findFirst({
      where: { documentId: id, tenantId: scope.tenantId, sha256: key.digest },
      select: { id: true },
    });
    if (!registered) {
      throw new ConflictError("This evidence upload already contains a different file");
    }
    return id;
  }

  async discardStaged(
    scope: FinanceEvidenceScope,
    uploadId: string,
    staged: StagedVendorBillDocument
  ) {
    const owner = this.uploadOwner(scope, uploadId);
    const attemptId = this.attemptFor(owner, staged)?.id;
    if (attemptId) {
      await this.originals.discardUnregisteredAttempt(owner, folder, attemptId);
    }
  }

  private attemptFor(
    owner: ReturnType<FinanceEvidenceDocumentsAdapter["uploadOwner"]>,
    staged: StagedVendorBillDocument
  ) {
    const directory = this.originals.directory(owner, folder);
    if (!staged.objectKey.startsWith(directory)) {
      return null;
    }
    const candidate = evidenceKey.exec(staged.objectKey.slice(directory.length));
    return candidate ? { id: candidate[1], digest: candidate[2] } : null;
  }

  async attachExisting(owner: FinanceEvidenceOwner, documentId: string, tx: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    const file = await client.file.findFirst({
      where: {
        documentId,
        ...this.scopedFiles(owner),
      },
      select: { id: true },
    });
    if (!file) {
      return false;
    }
    const entityId = this.binding(owner);
    await client.documentLink.upsert({
      where: { id: stableDigest([owner.tenantId, entityId, documentId]) },
      update: {},
      create: {
        id: stableDigest([owner.tenantId, entityId, documentId]),
        tenantId: owner.tenantId,
        entityType: "OTHER",
        entityId,
        documentId,
      },
    });
    return true;
  }

  async list(owner: FinanceEvidenceOwner): Promise<FinanceDocumentFile[]> {
    const files = await this.prisma.file.findMany({
      where: this.linkedFiles(owner),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        contentType: true,
        sizeBytes: true,
        createdAt: true,
        kind: true,
        document: { select: { title: true } },
      },
    });
    const generated = files.filter(({ kind }) => kind === "GENERATED");
    return files.map((file) => ({
      id: file.id,
      title: file.document.title ?? "Supporting document",
      kind: file.kind === "GENERATED" ? "generated" : "evidence",
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      revision:
        file.kind === "GENERATED"
          ? generated.length - generated.findIndex(({ id }) => id === file.id)
          : 1,
      current: file.kind !== "GENERATED" || generated[0]?.id === file.id,
      recordedAt: file.createdAt.toISOString(),
    }));
  }

  async previewTitles(
    scope: FinanceEvidenceScope,
    kind: "VENDOR_BILL" | "EXPENSE",
    ownerIds: readonly string[],
    search?: string
  ) {
    const titles = new Map<string, string>();
    if (!ownerIds.length) {
      return titles;
    }
    const owners = new Map(ownerIds.map((id) => [this.binding({ ...scope, kind, id }), id]));
    const escapedSearch = search?.replace(/[\\%_]/g, "\\$&");
    const fileScope = this.scopedFiles(scope);
    const groups = await this.prisma.documentLink.groupBy({
      by: ["entityId"],
      where: {
        tenantId: scope.tenantId,
        entityType: "OTHER",
        entityId: { in: [...owners.keys()] },
        document: {
          ...fileScope.document,
          files: { some: fileScope },
          ...(escapedSearch && { title: { contains: escapedSearch, mode: "insensitive" } }),
        },
      },
      _max: { documentId: true },
    });
    if (!groups.length) {
      return titles;
    }
    const documents = await this.prisma.document.findMany({
      where: {
        ...fileScope.document,
        id: { in: groups.flatMap(({ _max }) => (_max.documentId ? [_max.documentId] : [])) },
      },
      select: { id: true, title: true },
    });
    const documentsById = new Map(documents.map(({ id, title }) => [id, title]));
    for (const { entityId, _max } of groups) {
      const ownerId = owners.get(entityId);
      if (ownerId && _max.documentId && documentsById.has(_max.documentId)) {
        titles.set(ownerId, documentsById.get(_max.documentId) ?? "Supporting document");
      }
    }
    return titles;
  }

  async downloadUrl(owner: FinanceEvidenceOwner, fileId: string) {
    const file = await this.prisma.file.findFirst({
      where: { ...this.linkedFiles(owner), id: fileId },
      select: { tenantId: true, objectKey: true, storageProvider: true, bucket: true },
    });
    if (!file) {
      return null;
    }
    return this.fileStorage.forFile(file).createSignedDownloadUrl({
      tenantId: file.tenantId,
      objectKey: file.objectKey,
      expiresInSeconds: 120,
    });
  }

  private linkedFiles(owner: FinanceEvidenceOwner) {
    const scope = this.scopedFiles(owner);
    return {
      ...scope,
      document: {
        ...scope.document,
        links: {
          some: {
            tenantId: owner.tenantId,
            entityType: "OTHER" as const,
            entityId: this.binding(owner),
          },
        },
      },
    };
  }

  private scopedFiles(scope: FinanceEvidenceScope) {
    const prefix = this.env.STORAGE_KEY_PREFIX ? `${this.env.STORAGE_KEY_PREFIX}/` : "";
    return {
      isPublic: false,
      contentType: { in: [...MIME] },
      document: { status: "READY" as const, archivedAt: null },
      OR: [
        {
          tenantId: scope.tenantId,
          document: { tenantId: scope.tenantId },
          objectKey: {
            startsWith: `${prefix}tenant/${scope.tenantId}/workspaces/${scope.workspaceId}/`,
          },
        },
        {
          tenantId: scope.workspaceId,
          document: { tenantId: scope.workspaceId },
          objectKey: { startsWith: `${prefix}tenant/${scope.workspaceId}/invoices/` },
        },
      ],
    };
  }

  private uploadOwner(scope: FinanceEvidenceScope, uploadId: string) {
    return { ...scope, id: stableDigest([scope.tenantId, scope.workspaceId, uploadId]) };
  }

  private binding(owner: FinanceEvidenceOwner) {
    return `finance-evidence:${stableDigest([owner.workspaceId, owner.kind, owner.id])}`;
  }
}
