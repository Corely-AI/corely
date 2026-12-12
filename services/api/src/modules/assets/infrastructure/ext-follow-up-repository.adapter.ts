import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import { EquipmentReminderSchema, type EquipmentReminder } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type { AssetsScope } from "../application/ports/assets-repository.port";
import type {
  FollowUpRepositoryPort,
  StoredPurchaseReference,
} from "../application/ports/follow-up-repository.port";
import { ASSETS_MODULE_ID } from "./ext-assets-repository.adapter";

const purchaseReferenceSchema = z
  .object({ version: z.number().int().positive(), vendorBillId: z.string().nullable() })
  .strict();
const partition = (scope: AssetsScope, kind: "reminders" | "purchase-references") => ({
  tenantId: scope.tenantId,
  moduleId: ASSETS_MODULE_ID,
  scope: `workspace:${scope.workspaceId}:${kind}`,
});

/** ext.kv persistence for reminders and bill links (moduleId `assets`). */
@Injectable()
export class ExtFollowUpRepositoryAdapter implements FollowUpRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  async listReminders(scope: AssetsScope, tx?: TransactionContext): Promise<EquipmentReminder[]> {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: partition(scope, "reminders"),
      select: { value: true },
    });
    return rows.map((row) => EquipmentReminderSchema.parse(row.value));
  }

  async getReminder(scope: AssetsScope, key: string, tx?: TransactionContext) {
    const row = await this.kv.get({ ...partition(scope, "reminders"), key }, tx);
    return row ? EquipmentReminderSchema.parse(row.value) : null;
  }

  async saveReminder(scope: AssetsScope, reminder: EquipmentReminder, tx: TransactionContext) {
    await this.kv.set({ ...partition(scope, "reminders"), key: reminder.key, value: reminder }, tx);
  }

  async getPurchaseReference(
    scope: AssetsScope,
    equipmentId: string,
    tx?: TransactionContext
  ): Promise<StoredPurchaseReference | null> {
    const row = await this.kv.get(
      { ...partition(scope, "purchase-references"), key: equipmentId },
      tx
    );
    return row ? (purchaseReferenceSchema.parse(row.value) as StoredPurchaseReference) : null;
  }

  async savePurchaseReference(
    scope: AssetsScope,
    equipmentId: string,
    reference: StoredPurchaseReference,
    tx: TransactionContext
  ) {
    await this.kv.set(
      { ...partition(scope, "purchase-references"), key: equipmentId, value: { ...reference } },
      tx
    );
  }
}
