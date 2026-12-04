import type { CrmNavigationTarget } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const CRM_FAVORITES_REPOSITORY = Symbol("CRM_FAVORITES_REPOSITORY");
export type StoredCrmFavorites = {
  version: number;
  items: { key: string; target: CrmNavigationTarget }[];
};
export type CrmFavoritesOwner = { tenantId: string; workspaceId: string; userId: string };
export interface CrmFavoritesRepository {
  lock(owner: CrmFavoritesOwner, tx: TransactionContext): Promise<void>;
  get(owner: CrmFavoritesOwner, tx?: TransactionContext): Promise<StoredCrmFavorites>;
  save(
    owner: CrmFavoritesOwner,
    collection: StoredCrmFavorites,
    tx: TransactionContext
  ): Promise<void>;
}
