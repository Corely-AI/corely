import type { DealSavedView } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const DEAL_VIEW_REPO = Symbol("crm.deal-view-repository");
export interface DealViewRepository {
  read(tenantId: string, scope: string, tx?: TransactionContext): Promise<DealSavedView[]>;
  lock(tenantId: string, scope: string, tx: TransactionContext): Promise<void>;
  isRetired(tenantId: string, scope: string, id: string, tx: TransactionContext): Promise<boolean>;
  retire(tenantId: string, scope: string, id: string, tx: TransactionContext): Promise<void>;
  write(
    tenantId: string,
    scope: string,
    views: DealSavedView[],
    tx: TransactionContext
  ): Promise<void>;
}
