import { Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { PrismaService } from "@corely/data";
import type { FinanceDocumentFile } from "@corely/contracts";
import { InvoicePdfStorage } from "../../../../shared/infrastructure/invoice-pdf-storage.module";

import type {
  FinanceDocumentFilesPort,
  FinanceDocumentRead,
  FinanceDocumentScope,
} from "../../application/ports/finance-document-files.port";

/** Internal Documents reads. The catalog authorizes the business record before using these. */
@Injectable()
export class FinanceDocumentFiles implements FinanceDocumentFilesPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly env: EnvService,
    private readonly storage: InvoicePdfStorage
  ) {}

  async original(
    scope: FinanceDocumentScope,
    documentId: string
  ): Promise<FinanceDocumentRead | null> {
    const file = await this.prisma.file.findFirst({
      where: {
        tenantId: scope.tenantId,
        documentId,
        isPublic: false,
        kind: "ORIGINAL",
        objectKey: {
          startsWith: this.key(`tenant/${scope.tenantId}/workspaces/${scope.workspaceId}/`),
        },
        document: { tenantId: scope.tenantId, status: "READY", archivedAt: null },
      },
      include: { document: { select: { title: true } } },
      orderBy: { createdAt: "desc" },
    });
    return file
      ? {
          view: this.view({ ...file, title: file.document.title }, "original", 1, true),
          download: () => this.download(file),
        }
      : null;
  }

  async expenseAttachments(
    scope: FinanceDocumentScope,
    expenseIds: string[]
  ): Promise<Map<string, FinanceDocumentRead[]>> {
    const attachments = new Map<string, FinanceDocumentRead[]>();
    if (!expenseIds.length) {
      return attachments;
    }
    // The expense owner has already resolved these records in the selected workspace.
    // Generic manual uploads and their EXPENSE links belong to the authenticated tenant.
    const expenseLinks = {
      tenantId: scope.tenantId,
      entityType: "EXPENSE" as const,
      entityId: { in: expenseIds },
    };
    const files = await this.prisma.file.findMany({
      where: {
        tenantId: scope.tenantId,
        kind: "ORIGINAL",
        isPublic: false,
        sizeBytes: { gt: 0 },
        objectKey: { startsWith: this.key(`tenant/${scope.tenantId}/documents/`) },
        document: {
          tenantId: scope.tenantId,
          type: "UPLOAD",
          // Legacy base64 uploads store their filename as a title after writing the bytes.
          // An unfinished signed upload intent has no title, even when it declares a file size.
          OR: [{ status: "READY" }, { status: "PENDING", title: { not: null } }],
          archivedAt: null,
          links: { some: expenseLinks },
        },
      },
      include: {
        document: {
          select: {
            title: true,
            links: { where: expenseLinks, select: { entityId: true }, distinct: ["entityId"] },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    for (const file of files) {
      const attachment = {
        view: this.view({ ...file, title: file.document.title }, "original", 1, true),
        download: () => this.download(file),
      };
      for (const { entityId } of file.document.links) {
        const existing = attachments.get(entityId) ?? [];
        existing.push(attachment);
        attachments.set(entityId, existing);
      }
    }
    return attachments;
  }

  async invoice(scope: FinanceDocumentScope, invoiceId: string): Promise<FinanceDocumentRead[]> {
    const workspaceId = scope.workspaceId;
    const key = this.key(`tenant/${workspaceId}/invoices/${invoiceId}`);
    const files = await this.prisma.file.findMany({
      where: {
        tenantId: workspaceId,
        isPublic: false,
        contentType: "application/pdf",
        sizeBytes: { gt: 0 },
        kind: { in: ["GENERATED", "DERIVED"] },
        OR: [
          { objectKey: `${key}/invoice.pdf` },
          { objectKey: { startsWith: `${key}~pdf-v1~`, endsWith: "/invoice.pdf" } },
        ],
        document: {
          tenantId: workspaceId,
          type: "INVOICE_PDF",
          archivedAt: null,
          links: { some: { tenantId: workspaceId, entityType: "INVOICE", entityId: invoiceId } },
        },
      },
      include: { document: { select: { status: true, updatedAt: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const revisions = files.filter(({ kind }) => kind === "DERIVED");
    const latest = files
      .filter(
        (file) =>
          file.kind === "GENERATED" && (file.document.status === "READY" || Boolean(file.sha256))
      )
      .sort(
        (left, right) => right.document.updatedAt.getTime() - left.document.updatedAt.getTime()
      )[0];
    const isCurrent = latest?.document.status === "READY";
    return [
      ...revisions.map((file, index) => ({
        view: this.view({ ...file, title: "Invoice PDF" }, "generated", index + 1, false),
        download: () => this.download(file),
      })),
      ...(latest
        ? [
            {
              download: () => this.download(latest),
              view: this.view(
                {
                  ...latest,
                  title: "Invoice PDF",
                  createdAt: isCurrent ? latest.document.updatedAt : latest.createdAt,
                },
                "generated",
                revisions.length + 1,
                isCurrent
              ),
            },
          ]
        : []),
    ].reverse();
  }

  private async download(file: {
    tenantId: string;
    objectKey: string;
    storageProvider: string;
    bucket: string;
  }) {
    const signed = await this.storage.forFile(file).createSignedDownloadUrl({
      tenantId: file.tenantId,
      objectKey: file.objectKey,
      expiresInSeconds: 120,
    });
    return { url: signed.url };
  }

  private key(value: string) {
    return this.env.STORAGE_KEY_PREFIX ? `${this.env.STORAGE_KEY_PREFIX}/${value}` : value;
  }

  private view(
    file: {
      id: string;
      title: string | null;
      contentType: string | null;
      sizeBytes: number | null;
      createdAt: Date;
    },
    kind: FinanceDocumentFile["kind"],
    revision: number,
    current: boolean
  ): FinanceDocumentFile {
    return {
      id: file.id,
      title: file.title ?? "Original document",
      kind,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      recordedAt: file.createdAt.toISOString(),
      revision,
      current,
    };
  }
}
