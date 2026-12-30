import type { VendorBillExportBatch, VendorBillExportRow } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { WorkspaceScope } from "../invoice-email-intake";

export interface VendorBillExportStore {
  batch(
    scope: WorkspaceScope,
    id: string,
    tx?: TransactionContext
  ): Promise<VendorBillExportBatch | null>;
  recent(scope: WorkspaceScope): Promise<VendorBillExportBatch[]>;
  recentRow(
    scope: WorkspaceScope,
    billId: string,
    tx?: TransactionContext
  ): Promise<{ batchId: string; row: VendorBillExportRow } | null>;
  save(scope: WorkspaceScope, batch: VendorBillExportBatch, tx: TransactionContext): Promise<void>;
  isArchived(scope: WorkspaceScope, id: string, tx: TransactionContext): Promise<boolean>;
  complete(
    scope: WorkspaceScope,
    batchId: string,
    rows: VendorBillExportRow[],
    tx: TransactionContext
  ): Promise<void>;
}
