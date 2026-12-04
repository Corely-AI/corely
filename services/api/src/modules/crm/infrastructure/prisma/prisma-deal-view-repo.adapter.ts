import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import { DealSavedViewSchema, type DealSavedView } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { DealViewRepository } from "../../application/ports/deal-view-repository.port";

@Injectable()
export class PrismaDealViewRepoAdapter implements DealViewRepository {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  async lock(tenantId: string, scope: string, tx: TransactionContext) {
    const key = JSON.stringify(["crm.deal-views", tenantId, scope]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  async read(tenantId: string, scope: string, tx?: TransactionContext) {
    const entry = await this.kv.get({ tenantId, moduleId: "crm", scope, key: "deal-views-v1" }, tx);
    return entry ? DealSavedViewSchema.array().max(100).parse(entry.value) : [];
  }
  async isRetired(tenantId: string, scope: string, id: string, tx: TransactionContext) {
    return !!(await this.kv.get(
      { tenantId, moduleId: "crm", scope, key: `retired-deal-view:${id}` },
      tx
    ));
  }
  async retire(tenantId: string, scope: string, id: string, tx: TransactionContext) {
    await this.kv.set(
      { tenantId, moduleId: "crm", scope, key: `retired-deal-view:${id}`, value: true },
      tx
    );
  }
  async write(tenantId: string, scope: string, views: DealSavedView[], tx: TransactionContext) {
    await this.kv.set({ tenantId, moduleId: "crm", scope, key: "deal-views-v1", value: views }, tx);
  }
}
