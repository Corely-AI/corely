import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";

export type ClientDocumentScope = { tenantId: string; workspaceId: string; engagementId: string };

@Injectable()
export class ClientDocumentGrantStore {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort
  ) {}

  async withLock<T>(scope: ClientDocumentScope, run: (tx: TransactionContext) => Promise<T>) {
    const lockKey = JSON.stringify([
      "coaching.client-documents",
      scope.tenantId,
      scope.workspaceId,
      scope.engagementId,
    ]);
    return this.uow.withinTransaction(async (tx) => {
      await getPrismaClient(this.prisma, tx)
        .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text`;
      return run(tx);
    });
  }

  async get(scope: ClientDocumentScope, tx?: TransactionContext) {
    return (await this.storage.get(this.key(scope), tx))?.value;
  }

  async save(scope: ClientDocumentScope, state: unknown, tx: TransactionContext) {
    await this.storage.set({ ...this.key(scope), value: state }, tx);
  }

  private key(scope: ClientDocumentScope) {
    return {
      tenantId: scope.tenantId,
      moduleId: "coaching-engagements",
      scope: "workspace:" + scope.workspaceId + ":client-documents",
      key: scope.engagementId,
    };
  }
}
