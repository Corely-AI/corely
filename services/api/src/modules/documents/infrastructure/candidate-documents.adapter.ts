import { createHash, randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { GcsObjectStorageAdapter } from "@corely/storage";
import type { DocumentObjectStorage } from "../../../shared/infrastructure/document-object-storage";
import type {
  CandidateDocumentScope,
  CandidateDocuments,
} from "../application/ports/candidate-documents.port";

const maxBytes = 2 * 1024 * 1024;
const safeId = /^[a-zA-Z0-9_-]+$/;

@Injectable()
export class CandidateDocumentsAdapter implements CandidateDocuments {
  constructor(
    @Inject(GcsObjectStorageAdapter) private readonly storage: DocumentObjectStorage,
    @Inject(EnvService)
    private readonly env: Pick<EnvService, "STORAGE_KEY_PREFIX" | "MAX_UPLOAD_BYTES">
  ) {}

  // Fail closed on bucket/prefix changes. An empty replacement bucket must never
  // be mistaken for successful erasure of files in the original bucket.
  private namespace() {
    return createHash("sha256")
      .update(
        JSON.stringify([
          this.storage.provider(),
          this.storage.bucket(),
          this.env.STORAGE_KEY_PREFIX || "",
        ])
      )
      .digest("hex")
      .slice(0, 16);
  }

  newId() {
    return `${this.namespace()}-${randomUUID()}`;
  }

  private directory(
    { tenantId, workspaceId }: CandidateDocumentScope,
    candidateId: string,
    documentId: string
  ) {
    if (
      ![tenantId, workspaceId, candidateId, documentId].every((id) => id && safeId.test(id)) ||
      !documentId.startsWith(`${this.namespace()}-`)
    ) {
      throw new Error("Invalid candidate document storage scope");
    }
    const root = this.env.STORAGE_KEY_PREFIX ? `${this.env.STORAGE_KEY_PREFIX}/` : "";
    return `${root}tenant/${tenantId}/workspaces/${workspaceId}/hiring/${candidateId}/${documentId}/`;
  }

  async put(
    scope: CandidateDocumentScope,
    candidateId: string,
    documentId: string,
    content: Buffer
  ) {
    if (
      content.length > Math.min(this.env.MAX_UPLOAD_BYTES ?? maxBytes, maxBytes) ||
      !content.subarray(0, 5).equals(Buffer.from("%PDF-"))
    ) {
      throw new BadRequestException("Invalid candidate PDF or file size");
    }
    // Keep filenames and all other candidate data out of keys and searchable records.
    await this.storage.putObject({
      tenantId: scope.tenantId,
      objectKey: this.directory(scope, candidateId, documentId) + "original",
      contentType: "application/pdf",
      bytes: content,
    });
  }

  async read(scope: CandidateDocumentScope, candidateId: string, documentId: string) {
    return this.storage.getObject({
      tenantId: scope.tenantId,
      objectKey: this.directory(scope, candidateId, documentId) + "original",
      maxBytes,
    });
  }

  async remove(scope: CandidateDocumentScope, candidateId: string, documentId: string) {
    const prefix = this.directory(scope, candidateId, documentId);
    await this.storage.deleteObjectsByPrefix({ tenantId: scope.tenantId, prefix });
    const remaining = await this.storage.headObject({
      tenantId: scope.tenantId,
      objectKey: prefix + "original",
    });
    if (remaining.exists) {
      throw new Error("Candidate document removal incomplete");
    }
  }
}
