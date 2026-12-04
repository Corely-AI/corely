import type { TransactionContext } from "@corely/kernel";

export const TENANT_FEATURE_OVERRIDES = Symbol("TENANT_FEATURE_OVERRIDES");

export interface TenantFeatureOverrides {
  list(
    tenantId: string,
    tx?: TransactionContext
  ): Promise<{ featureKey: string; valueJson: string }[]>;
  set(
    tenantId: string,
    featureKey: string,
    value: unknown,
    userId: string,
    tx: TransactionContext
  ): Promise<void>;
  remove(tenantId: string, featureKey: string, tx: TransactionContext): Promise<void>;
  withinSerializableTransaction<T>(action: (tx: TransactionContext) => Promise<T>): Promise<T>;
}
