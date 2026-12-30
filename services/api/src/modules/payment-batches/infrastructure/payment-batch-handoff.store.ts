import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import {
  PaymentBatchHandoffDeliverySchema,
  PaymentBatchHandoffSettingsSchema,
} from "@corely/contracts";

export type HandoffScope = { tenantId: string; workspaceId: string };
const moduleId = "finance.payment-batch-handoff";
const recordKey = (scope: HandoffScope, group: string, key: string) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `workspace:${scope.workspaceId}:${group}`,
  key,
});
const attemptSchema = PaymentBatchHandoffDeliverySchema.extend({
  createdAt: z.string().datetime(),
  dispatchStartedAt: z.string().datetime().nullable(),
  commandKey: z.string(),
});
export type HandoffAttempt = z.infer<typeof attemptSchema>;

@Injectable()
export class PaymentBatchHandoffStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {}

  async lock(scope: HandoffScope, tx: TransactionContext) {
    const key = JSON.stringify([moduleId, scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }

  async settings(scope: HandoffScope, tx?: TransactionContext) {
    const entry = await this.kv.get(recordKey(scope, "settings", "current"), tx);
    return entry ? PaymentBatchHandoffSettingsSchema.parse(entry.value) : null;
  }

  async setSettings(
    scope: HandoffScope,
    data: z.infer<typeof PaymentBatchHandoffSettingsSchema>,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...recordKey(scope, "settings", "current"), value: data }, tx);
  }

  async policy(scope: HandoffScope, tx?: TransactionContext) {
    const entry = await this.kv.get(recordKey(scope, "settings", "approval-policy"), tx);
    return entry ? z.string().parse(entry.value) : null;
  }

  async setPolicy(scope: HandoffScope, policyId: string, tx: TransactionContext) {
    await this.kv.set({ ...recordKey(scope, "settings", "approval-policy"), value: policyId }, tx);
  }

  async attempt(scope: HandoffScope, batchId: string, version: number, tx?: TransactionContext) {
    const entry = await this.kv.get(recordKey(scope, `delivery:${batchId}`, String(version)), tx);
    return entry ? attemptSchema.parse(entry.value) : null;
  }

  async saveAttempt(
    scope: HandoffScope,
    batchId: string,
    data: HandoffAttempt,
    tx: TransactionContext
  ) {
    await this.kv.set(
      { ...recordKey(scope, `delivery:${batchId}`, String(data.version)), value: data },
      tx
    );
  }
}
