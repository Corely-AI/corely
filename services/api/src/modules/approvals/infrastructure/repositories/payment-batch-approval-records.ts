import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter } from "@corely/data";
import { PaymentBatchHandoffReviewSchema, type PaymentBatchHandoffReview } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

type Workspace = { tenantId: string; workspaceId: string };
const key = (scope: Workspace, batchId: string, version: number) => ({
  tenantId: scope.tenantId,
  moduleId: "approvals.payment-batch",
  scope: `workspace:${scope.workspaceId}:batch:${batchId}`,
  key: String(version),
});

@Injectable()
export class PaymentBatchApprovalRecords {
  constructor(private readonly kv: PrismaExtKvAdapter) {}

  async approval(scope: Workspace, batchId: string, version: number, tx?: TransactionContext) {
    const entry = await this.kv.get(key(scope, batchId, version), tx);
    return entry ? PaymentBatchHandoffReviewSchema.parse(entry.value) : null;
  }

  async saveApproval(
    scope: Workspace,
    batchId: string,
    data: PaymentBatchHandoffReview,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...key(scope, batchId, data.version), value: data }, tx);
  }
}
