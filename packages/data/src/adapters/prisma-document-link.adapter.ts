import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { getPrismaClient } from "../uow/prisma-unit-of-work.adapter";
import type { DocumentLinkRepoPort, TransactionContext } from "@corely/kernel";
import { isRestrictedDocumentId, type DocumentLinkEntityType } from "@corely/domain";

@Injectable()
export class PrismaDocumentLinkAdapter implements DocumentLinkRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async createLink(
    params: {
      tenantId: string;
      documentId: string;
      entityType: DocumentLinkEntityType;
      entityId: string;
    },
    tx?: TransactionContext
  ): Promise<void> {
    if (isRestrictedDocumentId(params.documentId)) {
      throw new Error("Restricted document");
    }
    const client = getPrismaClient(this.prisma, tx);
    const existing = await client.documentLink.findFirst({
      where: {
        tenantId: params.tenantId,
        documentId: params.documentId,
        entityType: params.entityType,
        entityId: params.entityId,
      },
    });
    if (existing) {
      return;
    }
    await client.documentLink.create({
      data: {
        tenantId: params.tenantId,
        documentId: params.documentId,
        entityType: params.entityType,
        entityId: params.entityId,
      },
    });
  }

  async findDocumentIds(params: {
    tenantId: string;
    entityType: DocumentLinkEntityType;
    entityId: string;
  }): Promise<string[]> {
    const rows = await this.prisma.documentLink.findMany({
      where: {
        tenantId: params.tenantId,
        entityType: params.entityType,
        entityId: params.entityId,
      },
    });
    return rows.map((row) => row.documentId).filter((id) => !isRestrictedDocumentId(id));
  }

  async deleteLink(params: {
    tenantId: string;
    documentId: string;
    entityType: DocumentLinkEntityType;
    entityId: string;
  }): Promise<void> {
    if (isRestrictedDocumentId(params.documentId)) {
      throw new Error("Restricted document");
    }
    await this.prisma.documentLink.deleteMany({
      where: {
        tenantId: params.tenantId,
        documentId: params.documentId,
        entityType: params.entityType,
        entityId: params.entityId,
      },
    });
  }
}
