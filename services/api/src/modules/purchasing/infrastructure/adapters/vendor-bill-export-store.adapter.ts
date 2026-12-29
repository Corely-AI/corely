import {
  VendorBillExportBatchSchema,
  VendorBillExportIdSchema,
  VendorBillExportRowSchema,
  type VendorBillExportBatch,
  type VendorBillExportRow,
} from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { WorkspaceScope } from "../../application/invoice-email-intake";
import type { VendorBillExportStore } from "../../application/ports/vendor-bill-export-store.port";

const last = z.object({ batchId: VendorBillExportIdSchema, row: VendorBillExportRowSchema });
const recentIds = z.array(VendorBillExportIdSchema).max(12);
const location = (scope: WorkspaceScope, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: "purchasing",
  scope: `workspace:${scope.workspaceId}:bill-exports`,
  key,
});

@Injectable()
export class VendorBillExportStoreAdapter implements VendorBillExportStore {
  constructor(private readonly kv: PrismaExtKvAdapter) {}

  async batch(scope: WorkspaceScope, id: string, tx?: TransactionContext) {
    const value = await this.kv.get(location(scope, `batch:${id}`), tx);
    return value ? VendorBillExportBatchSchema.parse(value.value) : null;
  }

  async recent(scope: WorkspaceScope) {
    const index = await this.kv.get(location(scope, "recent"));
    const ids = index ? recentIds.parse(index.value) : [];
    const batches = await Promise.all(ids.map((id) => this.batch(scope, id)));
    return batches.filter((batch): batch is VendorBillExportBatch => Boolean(batch));
  }

  async recentRow(scope: WorkspaceScope, billId: string, tx?: TransactionContext) {
    const value = await this.kv.get(location(scope, `archived-row:${billId}`), tx);
    if (!value) {
      return null;
    }
    const { batchId, row } = last.parse(value.value);
    return { batchId, row };
  }

  async save(scope: WorkspaceScope, batch: VendorBillExportBatch, tx: TransactionContext) {
    await this.kv.set({ ...location(scope, `batch:${batch.id}`), value: batch }, tx);
    const index = await this.kv.get(location(scope, "recent"), tx);
    const ids = index ? recentIds.parse(index.value) : [];
    await this.kv.set({ ...location(scope, "recent"), value: [batch.id, ...ids].slice(0, 12) }, tx);
  }

  async isArchived(scope: WorkspaceScope, id: string, tx: TransactionContext) {
    return Boolean(await this.kv.get(location(scope, `archived:${id}`), tx));
  }

  async complete(
    scope: WorkspaceScope,
    batchId: string,
    rows: VendorBillExportRow[],
    tx: TransactionContext
  ) {
    for (const row of rows) {
      await this.kv.set(
        { ...location(scope, `archived-row:${row.billId}`), value: { batchId, row } },
        tx
      );
    }
    await this.kv.set({ ...location(scope, `archived:${batchId}`), value: { batchId } }, tx);
  }
}
