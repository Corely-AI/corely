import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient as transactionClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  type TenantAppInstallRepositoryPort,
  type TenantAppInstallEntity,
  type CreateTenantAppInstallDto,
  type UpdateTenantAppInstallDto,
} from "../../application/ports/tenant-app-install-repository.port";

type PrismaTransactionContext = TransactionContext & { prisma: PrismaService };

function getPrismaClient(prisma: PrismaService, tx?: TransactionContext) {
  const prismaTx = tx as PrismaTransactionContext | undefined;
  // Accept both the historical wrapped context and the shared direct transaction client.
  return prismaTx?.prisma ?? transactionClient(prisma, tx);
}

@Injectable()
export class PrismaTenantAppInstallRepositoryAdapter implements TenantAppInstallRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async withTenantLock<T>(
    tenantId: string,
    action: (tx: TransactionContext) => Promise<T>,
    tx?: TransactionContext
  ): Promise<T> {
    const locked = async (transaction: TransactionContext) => {
      const client = getPrismaClient(this.prisma, transaction);
      const key = `platform.app-installs:${tenantId}`;
      await client.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      return action(transaction);
    };
    if (tx) {
      return locked(tx);
    }
    return this.prisma.$transaction((client) => locked(client as unknown as TransactionContext));
  }

  async findByTenantAndApp(
    tenantId: string,
    appId: string,
    tx?: TransactionContext
  ): Promise<TenantAppInstallEntity | null> {
    const client = getPrismaClient(this.prisma, tx);

    return await client.tenantAppInstall.findUnique({
      where: {
        tenantId_appId: {
          tenantId,
          appId,
        },
      },
    });
  }

  async listByTenant(tenantId: string, tx?: TransactionContext): Promise<TenantAppInstallEntity[]> {
    const client = getPrismaClient(this.prisma, tx);

    return await client.tenantAppInstall.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
    });
  }

  async listEnabledByTenant(
    tenantId: string,
    tx?: TransactionContext
  ): Promise<TenantAppInstallEntity[]> {
    const client = getPrismaClient(this.prisma, tx);

    return await client.tenantAppInstall.findMany({
      where: {
        tenantId,
        enabled: true,
      },
      orderBy: { createdAt: "asc" },
    });
  }

  async upsert(
    data: CreateTenantAppInstallDto,
    tx?: TransactionContext
  ): Promise<TenantAppInstallEntity> {
    const client = getPrismaClient(this.prisma, tx);

    return await client.tenantAppInstall.upsert({
      where: {
        tenantId_appId: {
          tenantId: data.tenantId,
          appId: data.appId,
        },
      },
      create: {
        id: data.id,
        tenantId: data.tenantId,
        appId: data.appId,
        enabled: data.enabled,
        installedVersion: data.installedVersion,
        configJson: data.configJson,
        enabledAt: data.enabledAt,
        enabledByUserId: data.enabledByUserId,
      },
      update: {
        enabled: data.enabled,
        installedVersion: data.installedVersion,
        configJson: data.configJson,
        enabledAt: data.enabledAt,
        enabledByUserId: data.enabledByUserId,
      },
    });
  }

  async insertIfMissing(
    data: CreateTenantAppInstallDto,
    tx?: TransactionContext
  ): Promise<TenantAppInstallEntity> {
    const client = getPrismaClient(this.prisma, tx);
    await client.tenantAppInstall.createMany({ data: [data], skipDuplicates: true });
    return client.tenantAppInstall.findUniqueOrThrow({
      where: { tenantId_appId: { tenantId: data.tenantId, appId: data.appId } },
    });
  }

  async update(
    id: string,
    data: UpdateTenantAppInstallDto,
    tx?: TransactionContext
  ): Promise<TenantAppInstallEntity> {
    const client = getPrismaClient(this.prisma, tx);

    return await client.tenantAppInstall.update({
      where: { id },
      data,
    });
  }

  async delete(id: string, tx?: TransactionContext): Promise<void> {
    const client = getPrismaClient(this.prisma, tx);

    await client.tenantAppInstall.delete({
      where: { id },
    });
  }
}
