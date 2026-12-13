import type { EquipmentReminder } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { AssetsScope } from "./assets-repository.port";

export interface StoredPurchaseReference {
  version: number;
  vendorBillId: string | null;
}

/** Writes run inside `AssetsRepositoryPort.transaction`, which serializes a workspace. */
export interface FollowUpRepositoryPort {
  listReminders(scope: AssetsScope, tx?: TransactionContext): Promise<EquipmentReminder[]>;
  getReminder(
    scope: AssetsScope,
    key: string,
    tx?: TransactionContext
  ): Promise<EquipmentReminder | null>;
  saveReminder(
    scope: AssetsScope,
    reminder: EquipmentReminder,
    tx: TransactionContext
  ): Promise<void>;
  getPurchaseReference(
    scope: AssetsScope,
    equipmentId: string,
    tx?: TransactionContext
  ): Promise<StoredPurchaseReference | null>;
  savePurchaseReference(
    scope: AssetsScope,
    equipmentId: string,
    reference: StoredPurchaseReference,
    tx: TransactionContext
  ): Promise<void>;
}
export const FOLLOW_UP_REPOSITORY = Symbol("FOLLOW_UP_REPOSITORY");
