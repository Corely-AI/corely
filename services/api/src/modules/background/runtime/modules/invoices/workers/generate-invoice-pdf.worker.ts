import { createHash } from "node:crypto";
import { Injectable, Logger, Inject } from "@nestjs/common";
import { InvoicePdfStorage } from "@/shared/infrastructure/invoice-pdf-storage.module";
import { invoicePdfObjectKey } from "@/shared/infrastructure/invoice-pdf-object-key";
import { PrismaDocumentRepoAdapter, PrismaFileRepoAdapter } from "@corely/data";
import { type InvoicePdfModelPort } from "../application/ports/invoice-pdf-model.port";
import { type InvoicePdfRendererPort } from "../application/ports/invoice-pdf-renderer.port";
import { INVOICE_PDF_MODEL_PORT, INVOICE_PDF_RENDERER_PORT } from "../tokens";
import {
  INVOICE_PDF_PUBLICATION,
  type InvoicePdfPublicationPort,
} from "../../../../../documents/public";

type EventPayload = {
  tenantId: string;
  invoiceId: string;
  documentId: string;
  fileId: string;
};

@Injectable()
export class GenerateInvoicePdfWorker {
  private readonly logger = new Logger(GenerateInvoicePdfWorker.name);

  constructor(
    @Inject(PrismaDocumentRepoAdapter)
    private readonly documentRepo: Pick<PrismaDocumentRepoAdapter, "findById">,
    @Inject(PrismaFileRepoAdapter)
    private readonly fileRepo: Pick<PrismaFileRepoAdapter, "findById">,
    @Inject(InvoicePdfStorage) private readonly storage: Pick<InvoicePdfStorage, "forFile">,
    @Inject(INVOICE_PDF_MODEL_PORT) private readonly invoicePdfModel: InvoicePdfModelPort,
    @Inject(INVOICE_PDF_RENDERER_PORT) private readonly pdfRenderer: InvoicePdfRendererPort,
    @Inject(INVOICE_PDF_PUBLICATION) private readonly publication: InvoicePdfPublicationPort
  ) {}

  async handle(event: EventPayload) {
    const { tenantId, invoiceId, documentId, fileId } = event;
    const document = await this.documentRepo.findById(tenantId, documentId);
    const file = await this.fileRepo.findById(tenantId, fileId);

    if (
      !document ||
      document.type !== "INVOICE_PDF" ||
      !file ||
      file.kind !== "GENERATED" ||
      file.tenantId !== tenantId ||
      file.documentId !== document.id
    ) {
      this.logger.error("generate_invoice_pdf.missing_document_or_file", {
        documentId,
        fileId,
        tenantId,
      });
      return;
    }

    if (document.status !== "PENDING" && document.status !== "FAILED") {
      this.logger.log("generate_invoice_pdf.not_pending", {
        tenantId,
        invoiceId,
        documentId,
        fileId,
        status: document.status,
      });
      return;
    }

    const target = { ...event, documentUpdatedAt: document.updatedAt };
    try {
      const model = await this.invoicePdfModel.getInvoicePdfModel(tenantId, invoiceId);
      if (!model?.issuedSource) {
        throw new Error("An issued invoice is required for PDF generation");
      }
      const { issuedAt, workspaceId } = model.issuedSource;
      const issuance = { number: model.invoiceNumber, issuedAt };

      const pdfBytes = await this.pdfRenderer.renderInvoiceToPdf({
        tenantId,
        invoiceId,
        model,
      });

      const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
      const objectKey = invoicePdfObjectKey({
        objectKey: file.objectKey,
        invoiceId,
        issuance,
        sha256,
      });
      await this.storage.forFile(file).putObject({
        tenantId,
        objectKey,
        contentType: "application/pdf",
        bytes: pdfBytes,
      });

      if (!(await this.invoicePdfModel.matchesIssuance(workspaceId, invoiceId, issuance))) {
        throw new Error("The issued invoice changed during PDF generation");
      }
      const published = await this.publication.publish(target, {
        objectKey,
        sizeBytes: pdfBytes.length,
        sha256,
      });
      if (!published) {
        throw new Error("The invoice PDF render was superseded before publication");
      }
    } catch (error) {
      this.logger.error("generate_invoice_pdf.failed", {
        tenantId,
        invoiceId,
        documentId,
        error,
      });
      await this.publication.fail(
        target,
        error instanceof Error ? error.message : "PDF generation failed"
      );
      throw error;
    }
  }
}
