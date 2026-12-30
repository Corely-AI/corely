import { FinanceStatementSettingsSchema, type FinanceStatementSettings } from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";

@Injectable()
export class FinanceStatementSettingsStore {
  constructor(private readonly kv: PrismaExtKvAdapter) {}

  async get(actor: PaymentBatchActor, tx?: TransactionContext) {
    const stored = await this.kv.get(this.address(actor), tx);
    return stored
      ? FinanceStatementSettingsSchema.parse(stored.value)
      : { bank: null, supplier: null };
  }

  save(actor: PaymentBatchActor, settings: FinanceStatementSettings, tx: TransactionContext) {
    return this.kv.set({ ...this.address(actor), value: settings }, tx);
  }

  private address({ tenantId, workspaceId }: PaymentBatchActor) {
    return {
      tenantId,
      scope: `workspace:${workspaceId}`,
      moduleId: "finance.statement-import",
      key: "settings",
    };
  }
}
