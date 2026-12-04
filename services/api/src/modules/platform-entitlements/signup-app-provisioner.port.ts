import type { TransactionContext } from "@corely/kernel";

export const SIGNUP_APP_PROVISIONER = "platform-entitlements/signup-app-provisioner";

export interface SignupAppProvisioner {
  provisionSignupApps(tenantId: string, userId: string, tx: TransactionContext): Promise<void>;
}

export const NEW_TENANT_SALES_APP_PROVISIONER = "platform-entitlements/new-tenant-sales-apps";

export interface NewTenantSalesAppProvisioner {
  provisionNewTenantSalesApps(
    tenantId: string,
    userId: string,
    tx: TransactionContext
  ): Promise<void>;
}
