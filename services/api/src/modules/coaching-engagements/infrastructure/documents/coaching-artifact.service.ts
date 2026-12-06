import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  PrismaDocumentLinkAdapter,
  PrismaDocumentRepoAdapter,
  PrismaFileRepoAdapter,
} from "@corely/data";
import {
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  OBJECT_STORAGE_PORT,
  type ClockPort,
  type IdGeneratorPort,
  type ObjectStoragePort,
  type TransactionContext,
} from "@corely/kernel";
import type { GcsObjectStorageAdapter } from "@corely/storage";
import { DocumentAggregate } from "../../../documents/domain/document.aggregate";

type ArtifactLink = {
  entityType: "COACHING_ENGAGEMENT" | "COACHING_SESSION" | "PARTY";
  entityId: string;
};

type PdfArtifactInput = {
  tenantId: string;
  title: string;
  bytes: Buffer;
  links: ArtifactLink[];
  objectPath: string;
};

type StagedPdfArtifact = {
  documentId: string;
  persist(tx: TransactionContext): Promise<void>;
};

@Injectable()
export class CoachingArtifactService {
  private readonly logger = new Logger(CoachingArtifactService.name);

  constructor(
    private readonly documentRepo: PrismaDocumentRepoAdapter,
    private readonly fileRepo: PrismaFileRepoAdapter,
    private readonly linkRepo: PrismaDocumentLinkAdapter,
    @Inject(OBJECT_STORAGE_PORT)
    private readonly objectStorage: ObjectStoragePort &
      Pick<GcsObjectStorageAdapter, "deleteObjectsByPrefix">,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async createPdfArtifact(
    input: PdfArtifactInput
  ): Promise<{ documentId: string; fileId: string }> {
    const prefix = this.tenantPrefix(input.tenantId);
    const documentId = this.idGenerator.newId();
    const safeName = input.title.replace(/[^a-zA-Z0-9._-]/g, "-");
    const objectKey = `${prefix}/coaching/${input.objectPath}/${documentId}-${safeName}.pdf`;
    const document = this.makePdfArtifact(input, documentId, objectKey);

    await this.upload(input, objectKey);
    await this.persist(input, document);

    return { documentId, fileId: document.files[0].id };
  }

  async withStagedPdfArtifact<T>(
    input: PdfArtifactInput & { workspaceId: string },
    submit: (artifact: StagedPdfArtifact) => Promise<T>
  ): Promise<T> {
    const documentId = this.idGenerator.newId();
    const prefix = `${this.tenantPrefix(input.tenantId)}/workspaces/${input.workspaceId}/coaching/${input.objectPath}/${documentId}/`;
    const objectKey = prefix + "response.pdf";
    const document = this.makePdfArtifact(input, documentId, objectKey);
    let persistenceStarted = false;
    try {
      await this.upload(input, objectKey);
      return await submit({
        documentId,
        persist: async (tx) => {
          persistenceStarted = true;
          await this.persist(input, document, tx);
        },
      });
    } catch (error) {
      if (persistenceStarted) {
        this.logger.warn(
          `Retaining coaching PDF ${documentId} after a failed transaction response`
        );
      }
      throw error;
    } finally {
      // Once metadata persistence starts, a failed response alone cannot prove rollback.
      if (!persistenceStarted) {
        try {
          await this.objectStorage.deleteObjectsByPrefix({ tenantId: input.tenantId, prefix });
        } catch (error) {
          this.logger.error("Could not clean up an unused coaching response", error);
        }
      }
    }
  }

  private tenantPrefix(tenantId: string) {
    const prefix = process.env.STORAGE_KEY_PREFIX ? `${process.env.STORAGE_KEY_PREFIX}/` : "";
    return `${prefix}tenant/${tenantId}`;
  }

  private upload(input: PdfArtifactInput, objectKey: string) {
    return this.objectStorage.putObject({
      tenantId: input.tenantId,
      objectKey,
      contentType: "application/pdf",
      bytes: input.bytes,
    });
  }

  private makePdfArtifact(input: PdfArtifactInput, documentId: string, objectKey: string) {
    const now = this.clock.now();
    return DocumentAggregate.create({
      id: documentId,
      tenantId: input.tenantId,
      type: input.title.toLowerCase().includes("contract") ? "CONTRACT" : "OTHER",
      title: input.title,
      status: "READY",
      createdAt: now,
      file: {
        id: this.idGenerator.newId(),
        kind: "GENERATED",
        storageProvider: this.objectStorage.provider(),
        bucket: this.objectStorage.bucket(),
        objectKey,
        contentType: "application/pdf",
        sizeBytes: input.bytes.length,
        createdAt: now,
      },
    });
  }

  private async persist(
    input: PdfArtifactInput,
    document: DocumentAggregate,
    tx?: TransactionContext
  ) {
    await this.documentRepo.create(document, tx);
    await this.fileRepo.create(document.files[0], tx);
    for (const link of input.links) {
      await this.linkRepo.createLink(
        {
          tenantId: input.tenantId,
          documentId: document.id,
          entityType: link.entityType,
          entityId: link.entityId,
        },
        tx
      );
    }
  }

  async createSignedDownloadAttachment(input: {
    tenantId: string;
    documentId: string;
    filename: string;
  }) {
    const file =
      (await this.fileRepo.findByDocumentAndKind(input.tenantId, input.documentId, "GENERATED")) ??
      (await this.fileRepo.findByDocument(input.tenantId, input.documentId))[0] ??
      null;

    if (!file) {
      throw new Error(`No generated file found for document ${input.documentId}`);
    }

    const signed = await this.objectStorage.createSignedDownloadUrl({
      tenantId: input.tenantId,
      objectKey: file.objectKey,
      expiresInSeconds: 3600,
    });

    return {
      filename: input.filename,
      mimeType: file.contentType ?? "application/pdf",
      path: signed.url,
    };
  }
}
