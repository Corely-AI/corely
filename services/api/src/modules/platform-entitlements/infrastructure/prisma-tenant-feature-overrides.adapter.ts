import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { TenantFeatureOverrides } from "../application/tenant-feature-overrides.port";

@Injectable()
export class PrismaTenantFeatureOverrides implements TenantFeatureOverrides {
  constructor(private readonly prisma: PrismaService) {}

  list(tenantId: string, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).tenantFeatureOverride.findMany({
      where: { tenantId },
      select: { featureKey: true, valueJson: true },
    });
  }

  async set(
    tenantId: string,
    featureKey: string,
    value: unknown,
    userId: string,
    tx: TransactionContext
  ) {
    const fields = { valueJson: JSON.stringify(value), updatedBy: userId };
    await getPrismaClient(this.prisma, tx).tenantFeatureOverride.upsert({
      where: { tenantId_featureKey: { tenantId, featureKey } },
      create: { tenantId, featureKey, ...fields },
      update: fields,
    });
  }

  async remove(tenantId: string, featureKey: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).tenantFeatureOverride.deleteMany({
      where: { tenantId, featureKey },
    });
  }

  withinSerializableTransaction<T>(action: (tx: TransactionContext) => Promise<T>) {
    return this.prisma.$transaction((tx) => action(tx as unknown as TransactionContext), {
      isolationLevel: "Serializable",
    });
  }
}
