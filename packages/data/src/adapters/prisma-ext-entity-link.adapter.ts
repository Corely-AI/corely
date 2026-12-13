import { Injectable } from "@nestjs/common";
import type { ExtEntityLink as PrismaExtEntityLinkRecord } from "@prisma/client";
import type { TransactionContext } from "@corely/kernel";
import { PrismaService } from "../prisma/prisma.service";
import { getPrismaClient } from "../uow/prisma-unit-of-work.adapter";
import type {
  ExtEntityLinkPort,
  EntityLinkCreateInput,
  EntityLinkUpdateInput,
  EntityLinkDeleteInput,
  EntityLinkListInput,
  EntityLink,
} from "../ports/ext-storage.port";

/**
 * Prisma adapter for ExtEntityLink (Entity Links)
 *
 * Implements the ExtEntityLinkPort interface using Prisma to access the ext.entity_link table.
 * Provides module-scoped relationships between entities without schema changes.
 *
 * See: docs/architecture/DATABASE_PERSISTENCE_STRATEGY.md
 */
@Injectable()
export class PrismaExtEntityLinkAdapter implements ExtEntityLinkPort {
  // Maximum metadata payload size (1MB)
  private readonly MAX_METADATA_SIZE = 1024 * 1024;

  constructor(private readonly prisma: PrismaService) {}

  async create(input: EntityLinkCreateInput, tx?: TransactionContext): Promise<EntityLink> {
    // Validate metadata size if present
    if (input.metadata) {
      const metadataStr = JSON.stringify(input.metadata);
      if (Buffer.byteLength(metadataStr, "utf8") > this.MAX_METADATA_SIZE) {
        throw new Error(
          `ExtEntityLink metadata exceeds maximum size of ${this.MAX_METADATA_SIZE} bytes`
        );
      }
    }

    const record = await getPrismaClient(this.prisma, tx).extEntityLink.create({
      data: {
        tenantId: input.tenantId,
        moduleId: input.moduleId,
        fromEntityType: input.fromEntityType,
        fromEntityId: input.fromEntityId,
        toEntityType: input.toEntityType,
        toEntityId: input.toEntityId,
        linkType: input.linkType,
        metadata: input.metadata as any,
      },
    });

    return this.toDomain(record);
  }

  async update(input: EntityLinkUpdateInput): Promise<EntityLink> {
    if (input.metadata) {
      const metadataStr = JSON.stringify(input.metadata);
      if (Buffer.byteLength(metadataStr, "utf8") > this.MAX_METADATA_SIZE) {
        throw new Error(
          `ExtEntityLink metadata exceeds maximum size of ${this.MAX_METADATA_SIZE} bytes`
        );
      }
    }

    const record = await this.prisma.extEntityLink.update({
      where: {
        tenantId_moduleId_fromEntityType_fromEntityId_toEntityType_toEntityId_linkType: {
          tenantId: input.tenantId,
          moduleId: input.moduleId,
          fromEntityType: input.fromEntityType,
          fromEntityId: input.fromEntityId,
          toEntityType: input.toEntityType,
          toEntityId: input.toEntityId,
          linkType: input.linkType,
        },
      },
      data: {
        metadata: input.metadata as any,
      },
    });

    return this.toDomain(record);
  }

  async delete(input: EntityLinkDeleteInput, tx?: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx).extEntityLink.delete({
      where: {
        tenantId_moduleId_fromEntityType_fromEntityId_toEntityType_toEntityId_linkType: {
          tenantId: input.tenantId,
          moduleId: input.moduleId,
          fromEntityType: input.fromEntityType,
          fromEntityId: input.fromEntityId,
          toEntityType: input.toEntityType,
          toEntityId: input.toEntityId,
          linkType: input.linkType,
        },
      },
    });
  }

  async list(input: EntityLinkListInput, tx?: TransactionContext): Promise<EntityLink[]> {
    const records = await getPrismaClient(this.prisma, tx).extEntityLink.findMany({
      where: {
        tenantId: input.tenantId,
        ...(input.moduleId !== undefined ? { moduleId: input.moduleId } : {}),
        ...(input.fromEntityType !== undefined ? { fromEntityType: input.fromEntityType } : {}),
        ...(input.fromEntityId !== undefined ? { fromEntityId: input.fromEntityId } : {}),
        ...(input.toEntityType !== undefined ? { toEntityType: input.toEntityType } : {}),
        ...(input.toEntityId !== undefined ? { toEntityId: input.toEntityId } : {}),
        ...(input.linkType !== undefined ? { linkType: input.linkType } : {}),
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return records.map((record: PrismaExtEntityLinkRecord) => this.toDomain(record));
  }

  private toDomain(record: any): EntityLink {
    return {
      id: record.id,
      tenantId: record.tenantId,
      moduleId: record.moduleId,
      fromEntityType: record.fromEntityType,
      fromEntityId: record.fromEntityId,
      toEntityType: record.toEntityType,
      toEntityId: record.toEntityId,
      linkType: record.linkType,
      metadata: record.metadata,
      createdAt: record.createdAt,
    };
  }
}
