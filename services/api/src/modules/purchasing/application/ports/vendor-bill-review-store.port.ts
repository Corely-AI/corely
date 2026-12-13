import type { ExternalBillSchedule, VendorBillReviewEntry } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { WorkspaceScope } from "../invoice-email-intake";

export type BillReviewRecord = {
  history: VendorBillReviewEntry[];
  schedule: ExternalBillSchedule | null;
};

export interface VendorBillReviewStore {
  route(scope: WorkspaceScope, tx?: TransactionContext): Promise<string | null>;
  setRoute(scope: WorkspaceScope, policyId: string | null, tx: TransactionContext): Promise<void>;
  get(scope: WorkspaceScope, billId: string, tx?: TransactionContext): Promise<BillReviewRecord>;
  save(
    scope: WorkspaceScope,
    billId: string,
    record: BillReviewRecord,
    tx: TransactionContext
  ): Promise<void>;
}
