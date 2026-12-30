import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import { VendorBillTopUpViewSchema } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  SupplierTopUpStore,
  topUpPurposeDefaultSchema,
  topUpRecordSchema,
  type SupplierTopUpScope,
  type TopUpPurposeDefault,
  type TopUpRecord,
} from "../../application/ports/supplier-top-up-store.port";

const receiptSchema = z.object({ fingerprint: z.string(), result: VendorBillTopUpViewSchema });
const referenceSchema = z.object({ billId: z.string().nullable() });
const keyFor = (scope: SupplierTopUpScope, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: "purchasing",
  scope: `workspace:${scope.workspaceId}:top-up`,
  key,
});

@Injectable()
export class SupplierTopUpStoreAdapter extends SupplierTopUpStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {
    super();
  }

  async lock(scope: SupplierTopUpScope, tx: TransactionContext) {
    const key = JSON.stringify([scope.tenantId, scope.workspaceId, "supplier-top-ups"]);
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT 1::integer FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))
    `;
  }

  async supplierDefault(scope: SupplierTopUpScope, supplierId: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, `supplier:${supplierId}`), tx);
    return row && topUpPurposeDefaultSchema.parse(row.value);
  }

  async saveDefault(
    scope: SupplierTopUpScope,
    supplierId: string,
    record: TopUpPurposeDefault,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, `supplier:${supplierId}`), value: record }, tx);
  }

  async getBill(scope: SupplierTopUpScope, billId: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, `bill:${billId}`), tx);
    return row && topUpRecordSchema.parse(row.value);
  }

  async saveBill(
    scope: SupplierTopUpScope,
    billId: string,
    record: TopUpRecord,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, `bill:${billId}`), value: record }, tx);
  }

  async referenceOwner(
    scope: SupplierTopUpScope,
    supplierId: string,
    kind: "bill" | "credit",
    reference: string,
    tx: TransactionContext
  ) {
    const key = JSON.stringify([kind, supplierId, reference]);
    const row = await this.kv.get(keyFor(scope, key), tx);
    return row ? referenceSchema.parse(row.value).billId : null;
  }

  async saveReferenceOwner(
    scope: SupplierTopUpScope,
    supplierId: string,
    kind: "bill" | "credit",
    reference: string,
    billId: string | null,
    tx: TransactionContext
  ) {
    const key = JSON.stringify([kind, supplierId, reference]);
    await this.kv.set({ ...keyFor(scope, key), value: { billId } }, tx);
  }

  async getReceipt(
    scope: SupplierTopUpScope,
    billId: string,
    commandId: string,
    tx: TransactionContext
  ) {
    const row = await this.kv.get(keyFor(scope, `command:${billId}:${commandId}`), tx);
    if (!row) {
      return null;
    }
    const { fingerprint, result } = receiptSchema.parse(row.value);
    if (!fingerprint || !result) {
      throw new Error("Supplier top-up command receipt is incomplete");
    }
    return { fingerprint, result };
  }

  async saveReceipt(
    scope: SupplierTopUpScope,
    billId: string,
    commandId: string,
    receipt: z.infer<typeof receiptSchema>,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, `command:${billId}:${commandId}`), value: receipt }, tx);
  }
}
