import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import type { Prisma } from "@prisma/client";
import { stableDigest } from "../../../../shared/utils/stable-digest";

import type {
  InvoicePdfPublicationPort,
  InvoicePdfPublicationTarget,
} from "../../application/ports/invoice-pdf-publication.port";

@Injectable()
export class PrismaInvoicePdfPublicationAdapter implements InvoicePdfPublicationPort {
  constructor(private readonly prisma: PrismaService) {}

  async publish(
    target: InvoicePdfPublicationTarget,
    file: { objectKey: string; sizeBytes: number; sha256: string }
  ) {
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.document.updateMany({
        where: this.renderGeneration(target),
        data: { status: "READY", errorMessage: null },
      });
      if (changed.count !== 1) {
        return false;
      }
      const previous = await tx.file.findFirst({
        where: {
          tenantId: target.tenantId,
          id: target.fileId,
          documentId: target.documentId,
          kind: "GENERATED",
        },
      });
      if (previous?.sha256 && previous.sizeBytes && previous.objectKey !== file.objectKey) {
        const id = stableDigest([previous.id, previous.objectKey, previous.sha256]);
        await tx.file.upsert({
          where: { id },
          update: {},
          create: {
            id,
            tenantId: previous.tenantId,
            documentId: previous.documentId,
            kind: "DERIVED",
            storageProvider: previous.storageProvider,
            bucket: previous.bucket,
            objectKey: previous.objectKey,
            isPublic: false,
            contentType: "application/pdf",
            sizeBytes: previous.sizeBytes,
            sha256: previous.sha256,
          },
        });
      }
      const saved = await tx.file.updateMany({
        where: {
          tenantId: target.tenantId,
          id: target.fileId,
          documentId: target.documentId,
          kind: "GENERATED",
        },
        data: { ...file, contentType: "application/pdf" },
      });
      if (saved.count !== 1) {
        throw new Error("Invoice PDF file changed before publication");
      }
      return true;
    });
  }

  async fail(target: InvoicePdfPublicationTarget, errorMessage: string) {
    await this.prisma.document.updateMany({
      where: this.renderGeneration(target),
      data: { status: "FAILED", errorMessage },
    });
  }

  private renderGeneration(target: InvoicePdfPublicationTarget): Prisma.DocumentWhereInput {
    return {
      tenantId: target.tenantId,
      id: target.documentId,
      type: "INVOICE_PDF",
      status: { in: ["PENDING", "FAILED"] },
      archivedAt: null,
      updatedAt: target.documentUpdatedAt,
      links: {
        some: { tenantId: target.tenantId, entityType: "INVOICE", entityId: target.invoiceId },
      },
    };
  }
}
