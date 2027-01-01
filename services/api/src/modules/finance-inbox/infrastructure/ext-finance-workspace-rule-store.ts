import {
  FinanceRuleOutcomeSchema,
  FinanceRuleOwnerEventSchema,
  FinanceWorkspaceRulesSchema,
  type FinanceWorkspaceRules,
} from "@corely/contracts";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import {
  FinanceWorkspaceRuleStore,
  type FinanceRuleActionReceipt,
  type FinanceRuleScope,
} from "../application/finance-workspace-rule-store";

const moduleId = "finance-inbox.workspace-rules";
const receiptSchema = z.object({
  outcome: z.unknown(),
  input: z.unknown(),
});
const keyFor = (scope: FinanceRuleScope, key: string) => ({
  tenantId: scope.tenantId,
  moduleId,
  scope: `workspace:${scope.workspaceId}`,
  key,
});

@Injectable()
export class ExtFinanceWorkspaceRuleStore implements FinanceWorkspaceRuleStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {}

  async read(scope: FinanceRuleScope, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "current"), tx);
    return row
      ? FinanceWorkspaceRulesSchema.parse(row.value)
      : { version: 0, enabled: false, rules: [], updatedAt: null };
  }

  async lock(scope: FinanceRuleScope, tx: TransactionContext) {
    const lockKey = JSON.stringify([moduleId, scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT 1::integer FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
    `;
  }

  async save(scope: FinanceRuleScope, value: FinanceWorkspaceRules, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, `version:${value.version}`), value }, tx);
    await this.kv.set({ ...keyFor(scope, "current"), value }, tx);
  }

  async receipt(scope: FinanceRuleScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, `action:${id}`), tx);
    if (!row) return null;
    const stored = receiptSchema.parse(row.value);
    return {
      outcome: FinanceRuleOutcomeSchema.parse(stored.outcome),
      input: FinanceRuleOwnerEventSchema.parse(stored.input),
    };
  }

  async saveReceipt(
    scope: FinanceRuleScope,
    receipt: FinanceRuleActionReceipt,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, `action:${receipt.outcome.id}`), value: receipt }, tx);
  }

  async outcomes(scope: FinanceRuleScope) {
    const { tenantId, scope: namespace } = keyFor(scope, "");
    const rows = await this.prisma.extKv.findMany({
      where: { tenantId, moduleId, scope: namespace, key: { startsWith: "action:" } },
      orderBy: [{ updatedAt: "desc" }, { key: "desc" }],
      take: 30,
      select: { value: true },
    });
    return rows.map(({ value }) =>
      FinanceRuleOutcomeSchema.parse(receiptSchema.parse(value).outcome)
    );
  }
}
