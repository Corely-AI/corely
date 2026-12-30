import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  RecurringPurchaseOrderStore,
  recurringOrderPeriodSchema,
  recurringOrderOriginSchema,
  type RecurringOrderOrigin,
  recurringOrderRecordSchema,
  type PurchaseScheduleScope,
  type RecurringOrderRecord,
  type RecurringOrderPeriod,
} from "../../application/ports/recurring-purchase-order-store.port";

const scopeKey = ({ tenantId, workspaceId }: PurchaseScheduleScope) => ({
  tenantId,
  moduleId: "purchasing",
  scope: `recurring-orders:${workspaceId}`,
});

@Injectable()
export class RecurringPurchaseOrderStoreAdapter extends RecurringPurchaseOrderStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {
    super();
  }

  async lock(scope: PurchaseScheduleScope, id: string, tx: TransactionContext) {
    const key = JSON.stringify([scope.tenantId, scope.workspaceId, "recurring-orders", id]);
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT 1::integer FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))
    `;
  }

  async list(scope: PurchaseScheduleScope) {
    const rows = await this.kv.list(scopeKey(scope));
    return rows.map(({ value }) => recurringOrderRecordSchema.parse(value));
  }

  async get(scope: PurchaseScheduleScope, id: string, tx: TransactionContext) {
    const row = await this.kv.get({ ...scopeKey(scope), key: id }, tx);
    return row && recurringOrderRecordSchema.parse(row.value);
  }

  async save(scope: PurchaseScheduleScope, record: RecurringOrderRecord, tx: TransactionContext) {
    await this.kv.set({ ...scopeKey(scope), key: record.id, value: record }, tx);
  }

  async getOrigin(scope: PurchaseScheduleScope, orderId: string, tx: TransactionContext) {
    const row = await this.kv.get(
      {
        ...scopeKey(scope),
        scope: `${scopeKey(scope).scope}:origins`,
        key: orderId,
      },
      tx
    );
    return row && recurringOrderOriginSchema.parse(row.value);
  }

  async setOrigin(
    scope: PurchaseScheduleScope,
    orderId: string,
    origin: RecurringOrderOrigin,
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        ...scopeKey(scope),
        scope: `${scopeKey(scope).scope}:origins`,
        key: orderId,
        value: origin,
      },
      tx
    );
  }

  async getPeriod(scope: PurchaseScheduleScope, id: string, date: string, tx: TransactionContext) {
    const key = { ...scopeKey(scope), scope: `${scopeKey(scope).scope}:${id}`, key: date };
    const row = await this.kv.get(key, tx);
    return row && recurringOrderPeriodSchema.parse(row.value);
  }

  async savePeriod(
    scope: PurchaseScheduleScope,
    id: string,
    date: string,
    period: RecurringOrderPeriod,
    tx: TransactionContext
  ) {
    const key = { ...scopeKey(scope), scope: `${scopeKey(scope).scope}:${id}`, key: date };
    await this.kv.set({ ...key, value: period }, tx);
  }
}
