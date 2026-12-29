import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { isRestrictedDocumentId } from "@corely/domain";
import type { ObjectStoragePort } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import { MAX_INBOUND_ATTACHMENT_BYTES } from "../../../../shared/inbound-email/receipt-attachment";

/** The owning Expense reader first authorizes the scoped expense and its approved revision. */
@Injectable()
export class ExpenseLinkedOriginals {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(GcsObjectStorageAdapter)
    private readonly storage: Pick<ObjectStoragePort, "getObject">
  ) {}

  async forExpense(tenantId: string, expenseId: string) {
    const files = await this.prisma.file.findMany({
      where: {
        tenantId,
        kind: "ORIGINAL",
        isPublic: false,
        sizeBytes: { lte: MAX_INBOUND_ATTACHMENT_BYTES },
        contentType: { in: ["application/pdf", "image/png", "image/jpeg"] },
        document: {
          tenantId,
          archivedAt: null,
          links: { some: { tenantId, entityType: "EXPENSE", entityId: expenseId } },
        },
      },
      orderBy: { id: "asc" },
      select: { id: true, documentId: true, sha256: true, contentType: true, objectKey: true },
    });
    return files.flatMap((file) => {
      const { contentType } = file;
      if (!contentType || isRestrictedDocumentId(file.documentId)) {
        return [];
      }
      return [
        {
          id: file.id,
          sha256: file.sha256,
          contentType,
          read: async () => ({
            bytes: await this.storage.getObject({
              tenantId,
              objectKey: file.objectKey,
              maxBytes: MAX_INBOUND_ATTACHMENT_BYTES,
            }),
            contentType,
          }),
        },
      ];
    });
  }
}
