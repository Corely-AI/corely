import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import { FinanceFollowUpSettingsSchema, type FinanceFollowUpSettings } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import {
  FinanceFollowUpStore,
  StoredFinanceFollowUpSchema,
  type FinanceFollowUpScope,
  type StoredFinanceFollowUp,
} from "../application/finance-follow-up-store";

const moduleId = "finance.follow-ups";
const keyFor = (actor: FinanceFollowUpScope, key: string) => ({
  tenantId: actor.tenantId,
  moduleId,
  scope: `workspace:${actor.workspaceId}`,
  key,
});

@Injectable()
export class ExtFinanceFollowUpStore extends FinanceFollowUpStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {
    super();
  }

  async lock(scope: FinanceFollowUpScope, tx: TransactionContext) {
    const key = JSON.stringify([moduleId, scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }

  async settings(scope: FinanceFollowUpScope, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "settings"), tx);
    return row ? FinanceFollowUpSettingsSchema.parse(row.value) : null;
  }

  async saveSettings(
    scope: FinanceFollowUpScope,
    settings: FinanceFollowUpSettings,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, "settings"), value: settings }, tx);
  }

  async get(scope: FinanceFollowUpScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, `item:${id}`), tx);
    return row ? StoredFinanceFollowUpSchema.parse(row.value) : null;
  }

  async save(
    scope: FinanceFollowUpScope,
    id: string,
    value: StoredFinanceFollowUp,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, `item:${id}`), value }, tx);
  }
}
