import { ExternalBillScheduleSchema, VendorBillReviewEntrySchema } from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { WorkspaceScope } from "../../application/invoice-email-intake";
import type {
  BillReviewRecord,
  VendorBillReviewStore,
} from "../../application/ports/vendor-bill-review-store.port";

const recordSchema = z.object({
  history: z.array(VendorBillReviewEntrySchema),
  schedule: ExternalBillScheduleSchema.nullable(),
});
const key = (scope: WorkspaceScope, name: string) => ({
  tenantId: scope.tenantId,
  moduleId: "purchasing",
  scope: `workspace:${scope.workspaceId}`,
  key: name,
});

@Injectable()
export class VendorBillReviewStoreAdapter implements VendorBillReviewStore {
  constructor(private readonly kv: PrismaExtKvAdapter) {}

  async route(scope: WorkspaceScope, tx?: TransactionContext) {
    const stored = await this.kv.get(key(scope, "bill-review-route"), tx);
    return stored
      ? z.object({ policyId: z.string().nullable() }).parse(stored.value).policyId
      : null;
  }

  async setRoute(scope: WorkspaceScope, policyId: string | null, tx: TransactionContext) {
    await this.kv.set({ ...key(scope, "bill-review-route"), value: { policyId } }, tx);
  }

  async get(
    scope: WorkspaceScope,
    billId: string,
    tx?: TransactionContext
  ): Promise<BillReviewRecord> {
    const stored = await this.kv.get(key(scope, `bill-review:${billId}`), tx);
    if (!stored) {
      return { history: [], schedule: null };
    }
    const { history, schedule } = recordSchema.parse(stored.value);
    return { history, schedule };
  }

  async histories(scope: WorkspaceScope, billIds: string[]) {
    if (!billIds.length) {
      return new Map<string, BillReviewRecord["history"]>();
    }
    const prefix = "bill-review:";
    const { tenantId, moduleId, scope: workspaceScope } = key(scope, "");
    const records = await this.kv.list({
      tenantId,
      moduleId,
      scope: workspaceScope,
      keys: billIds.map((id) => prefix + id),
    });
    return new Map(
      records.map(({ key, value }) => [key.slice(prefix.length), recordSchema.parse(value).history])
    );
  }

  async save(
    scope: WorkspaceScope,
    billId: string,
    record: BillReviewRecord,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...key(scope, `bill-review:${billId}`), value: record }, tx);
  }
}
