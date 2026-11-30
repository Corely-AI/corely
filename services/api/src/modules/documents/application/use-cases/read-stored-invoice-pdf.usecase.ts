import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import {
  ConflictError,
  ExternalServiceError,
  ObjectReadLimitError,
  type ObjectStoragePort,
} from "@corely/kernel";
import {
  classifyInvoicePdfObjectKey,
  type InvoicePdfIssuance,
} from "@/shared/infrastructure/invoice-pdf-object-key";
import type { DocumentRepoPort } from "../ports/document-repository.port";
import type { FileRepoPort } from "../ports/file-repository.port";

const maxInvoicePdfBytes = 15 * 1024 * 1024;

/** Internal Documents operation. The caller authorizes the invoice in the same workspace. */
export class ReadStoredInvoicePdfUseCase {
  constructor(
    private readonly documents: DocumentRepoPort,
    private readonly files: FileRepoPort,
    private readonly storageForFile: (file: {
      storageProvider: string;
      bucket: string;
    }) => ObjectStoragePort
  ) {}

  async execute(workspaceId: string, invoiceId: string, issuance: InvoicePdfIssuance) {
    const document = await this.documents.findByTypeAndEntityLink(
      workspaceId,
      "INVOICE_PDF",
      "INVOICE",
      invoiceId
    );

    if (!document || document.status === "PENDING") {
      throw new ConflictError(
        "Open Download PDF and wait for the issued PDF before exporting.",
        undefined,
        "INVOICE_ACCOUNTANT_PDF_PENDING"
      );
    }
    if (document.tenantId !== workspaceId || document.status !== "READY" || document.archivedAt) {
      throw new ConflictError(
        "The stored invoice PDF is unavailable. Check the PDF before exporting.",
        undefined,
        "INVOICE_ACCOUNTANT_PDF_UNAVAILABLE"
      );
    }

    const file = await this.files.findByDocumentAndKind(workspaceId, document.id, "GENERATED");
    if (
      !file ||
      file.tenantId !== workspaceId ||
      file.documentId !== document.id ||
      file.contentType !== "application/pdf" ||
      !file.sizeBytes ||
      file.sizeBytes > maxInvoicePdfBytes ||
      (file.sha256 != null && !/^[a-f0-9]{64}$/.test(file.sha256))
    ) {
      throw new ConflictError(
        "The stored PDF has no supported version or checksum. Review the original before exporting.",
        undefined,
        "INVOICE_ACCOUNTANT_PDF_UNVERIFIED"
      );
    }

    const version = classifyInvoicePdfObjectKey({
      objectKey: file.objectKey,
      workspaceId,
      invoiceId,
      issuance,
      sha256: file.sha256,
    });
    if (
      version === "mismatch" ||
      (version === "legacy" && document.updatedAt < issuance.issuedAt)
    ) {
      throw new ConflictError(
        "The stored PDF cannot be linked to this issuance. Review the original before exporting.",
        undefined,
        "INVOICE_ACCOUNTANT_PDF_UNAVAILABLE"
      );
    }

    let bytes: Buffer;
    try {
      const storage = this.storageForFile(file);
      bytes = await storage.getObject({
        tenantId: workspaceId,
        objectKey: file.objectKey,
        maxBytes: file.sizeBytes,
      });
    } catch (error) {
      if (error instanceof ObjectReadLimitError) {
        throw this.mismatch();
      }
      throw new ExternalServiceError("The stored invoice PDF could not be read.");
    }

    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (
      bytes.length !== file.sizeBytes ||
      bytes.subarray(0, 5).toString("ascii") !== "%PDF-" ||
      !bytes.subarray(-32).toString("ascii").trimEnd().endsWith("%%EOF") ||
      (file.sha256 != null && sha256 !== file.sha256)
    ) {
      throw this.mismatch();
    }

    // The legacy key does not prove which issuance was rendered, even if a checksum exists.
    if (version === "legacy") {
      try {
        const parsed = await PDFDocument.load(bytes, {
          throwOnInvalidObject: true,
          updateMetadata: false,
        });
        if (parsed.getPageCount() === 0) {
          throw new Error("Empty PDF");
        }
      } catch {
        throw new ConflictError(
          "The stored invoice PDF is invalid. Review the original before exporting.",
          undefined,
          "INVOICE_ACCOUNTANT_PDF_MISMATCH"
        );
      }
    }
    return {
      bytes,
      documentId: document.id,
      fileId: file.id,
      sha256,
      checksumOrigin:
        version === "legacy" ? ("CAPTURED_AT_EXPORT" as const) : ("VERIFIED_AT_RENDER" as const),
    };
  }

  private mismatch() {
    return new ConflictError(
      "The stored PDF no longer matches its saved version. Review the original before exporting.",
      undefined,
      "INVOICE_ACCOUNTANT_PDF_MISMATCH"
    );
  }
}
