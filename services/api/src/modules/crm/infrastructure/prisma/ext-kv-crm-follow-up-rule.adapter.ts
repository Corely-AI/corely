import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, type ExtKvPort, PrismaService, getPrismaClient } from "@corely/data";
import { CrmFollowUpRuleSchema, type CrmFollowUpRule } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type {
  CrmFollowUpRulePort,
  CrmRuleScope,
} from "../../application/ports/crm-follow-up-rule.port";
@Injectable()
export class ExtKvCrmFollowUpRuleAdapter implements CrmFollowUpRulePort {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  private key(scope: CrmRuleScope) {
    return {
      tenantId: scope.tenantId,
      moduleId: "crm",
      scope: JSON.stringify(["won-follow-up:v1", scope.workspaceId]),
      key: "policy",
    };
  }
  async get(scope: CrmRuleScope, tx?: TransactionContext) {
    const row = await this.kv.get(this.key(scope), tx);
    return row ? CrmFollowUpRuleSchema.parse(row.value) : null;
  }
  async lock(scope: CrmRuleScope, tx: TransactionContext) {
    const key = JSON.stringify(this.key(scope));
    await getPrismaClient(this.prisma, tx)
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
  }
  async save(scope: CrmRuleScope, policy: CrmFollowUpRule, tx: TransactionContext) {
    await this.kv.set({ ...this.key(scope), value: CrmFollowUpRuleSchema.parse(policy) }, tx);
  }
}
